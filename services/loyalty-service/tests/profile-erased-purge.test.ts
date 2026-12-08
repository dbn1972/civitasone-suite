/**
 * DEF-04 (loyalty side): consuming `cdp.profile.erased` purges every loyalty row keyed to the
 * data principal, leaves other members untouched, is idempotent, and is wired to the
 * topic cdp-service really publishes. Real Postgres through the loyalty_svc role (RLS on).
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { MemoryQueue, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../src/shared/db.js";
import { CONSUMED_EVENTS } from "../src/topics.js";
import { handleProfileErased, registerErasureConsumers } from "../src/modules/enrolments/erasure-consumer.js";

const TENANT = randomUUID();
const ACTOR = randomUUID();

function env(payload: Record<string, unknown>, messageId = randomUUID()): CommandEnvelope<unknown> {
  return {
    messageId, type: CONSUMED_EVENTS.profileErased, tenantId: TENANT, actorId: ACTOR,
    correlationId: randomUUID(), schemaVersion: "1.0", payload,
  } as CommandEnvelope<unknown>;
}

async function q<T = Record<string, unknown>>(text: ReturnType<typeof sql>): Promise<T[]> {
  return runWithTenant(TENANT, () => db.transaction(async (tx) => (await tx.execute(text)) as unknown as T[]));
}
async function n(table: string, where: string): Promise<number> {
  return (await q<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = '${TENANT}' AND ${where}`)))[0]!.n;
}

async function seedMember(programId: string, tierDefId: string, profileId: string): Promise<string> {
  const enrolmentId = randomUUID();
  await q(sql`INSERT INTO loyalty.enrolments (id, tenant_id, program_id, profile_id, created_by, updated_by)
    VALUES (${enrolmentId}, ${TENANT}, ${programId}, ${profileId}, ${ACTOR}, ${ACTOR})`);
  await q(sql`INSERT INTO loyalty.accruals (tenant_id, enrolment_id, points, source, created_by)
    VALUES (${TENANT}, ${enrolmentId}, 100, 'purchase', ${ACTOR})`);
  await q(sql`INSERT INTO loyalty.tier_assignments (tenant_id, enrolment_id, tier_definition_id)
    VALUES (${TENANT}, ${enrolmentId}, ${tierDefId})`);
  // One redemption through the enrolment path, one legacy row keyed only by member_id.
  await q(sql`INSERT INTO loyalty.redemptions (tenant_id, enrolment_id, points, reward_type, created_by)
    VALUES (${TENANT}, ${enrolmentId}, 10, 'voucher', ${ACTOR})`);
  await q(sql`INSERT INTO loyalty.redemptions (tenant_id, member_id, points, reward_type, created_by)
    VALUES (${TENANT}, ${profileId}, 5, 'voucher', ${ACTOR})`);
  return enrolmentId;
}

describe("DEF-04 loyalty purge on cdp.profile.erased (real DB)", () => {
  it("consumes the exact topic cdp-service publishes", () => {
    expect(CONSUMED_EVENTS.profileErased).toBe("cdp.profile.erased");
  });

  it("deletes the data principal's enrolments, accruals, tiers and redemptions, and nothing else", async () => {
    const programId = randomUUID();
    const tierDefId = randomUUID();
    await q(sql`INSERT INTO loyalty.programs (id, tenant_id, name, created_by, updated_by) VALUES (${programId}, ${TENANT}, 'Gold Club', ${ACTOR}, ${ACTOR})`);
    await q(sql`INSERT INTO loyalty.tier_definitions (id, tenant_id, program_id, name, level) VALUES (${tierDefId}, ${TENANT}, ${programId}, 'Base', 0)`);
    const subject = randomUUID();
    const bystander = randomUUID();
    await seedMember(programId, tierDefId, subject);
    const keepEnrolment = await seedMember(programId, tierDefId, bystander);

    const dsarId = randomUUID();
    const msg = env({ dsarId, profileId: subject, erasedAt: new Date().toISOString() });
    await runWithTenant(TENANT, () => handleProfileErased(msg));

    expect(await n("loyalty.enrolments", `profile_id = '${subject}'`)).toBe(0);
    expect(await n("loyalty.redemptions", `member_id = '${subject}'`)).toBe(0);
    // Only the bystander's rows remain across every child table.
    expect(await n("loyalty.enrolments", "true")).toBe(1);
    expect(await n("loyalty.accruals", "true")).toBe(1);
    expect(await n("loyalty.tier_assignments", "true")).toBe(1);
    expect(await n("loyalty.redemptions", "true")).toBe(2);
    expect(await n("loyalty.accruals", `enrolment_id = '${keepEnrolment}'`)).toBe(1);

    // Audit trail names the request and the counts, never the profile id.
    const audit = await q<{ payload: Record<string, unknown> }>(
      sql.raw(`SELECT payload FROM _outbox.messages WHERE tenant_id = '${TENANT}' AND topic = 'audit.event.record'`));
    const rec = audit.map((a) => a.payload).find((pl) => pl["action"] === "enrolment.erase_data_principal")!;
    expect(rec["resourceId"]).toBe(dsarId);
    expect(JSON.stringify(rec)).not.toContain(subject);
    expect((rec["details"] as Record<string, number>)["enrolments"]).toBe(1);

    // Idempotent: a re-delivery (new messageId) finds nothing and does not throw.
    await runWithTenant(TENANT, () => handleProfileErased(env({ dsarId, profileId: subject })));
    expect(await n("loyalty.enrolments", "true")).toBe(1);
  });

  it("a malformed payload is skipped without throwing", async () => {
    await expect(runWithTenant(TENANT, () => handleProfileErased(env({ dsarId: "nope" })))).resolves.toBeUndefined();
  });

  it("is subscribed on the queue under the consumed topic", async () => {
    const queue = new MemoryQueue();
    registerErasureConsumers(queue);
    await queue.start();
    const programId = randomUUID();
    const tierDefId = randomUUID();
    await q(sql`INSERT INTO loyalty.programs (id, tenant_id, name, created_by, updated_by) VALUES (${programId}, ${TENANT}, 'Silver', ${ACTOR}, ${ACTOR})`);
    await q(sql`INSERT INTO loyalty.tier_definitions (id, tenant_id, program_id, name, level) VALUES (${tierDefId}, ${TENANT}, ${programId}, 'Base', 0)`);
    const subject = randomUUID();
    await seedMember(programId, tierDefId, subject);
    await queue.publish(CONSUMED_EVENTS.profileErased, env({ dsarId: randomUUID(), profileId: subject }));
    await queue.drain();
    expect(await n("loyalty.enrolments", `profile_id = '${subject}'`)).toBe(0);
    await queue.stop();
  });
});
