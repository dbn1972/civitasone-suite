/**
 * DEF-04 (recommendation side): consuming `cdp.profile.erased` purges every recommendation
 * row about the data principal (served recommendations + their feedback and collateral,
 * profile predictive scores, cross-sell exposures/attributions) and nothing about anyone
 * else. Real Postgres through the recommendation_svc role (RLS on).
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { MemoryQueue, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../src/shared/db.js";
import { CONSUMED_EVENTS } from "../src/topics.js";
import { handleProfileErased, registerErasureConsumers } from "../src/modules/nba/erasure-consumer.js";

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
async function n(table: string, where = "true"): Promise<number> {
  return (await q<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM recommendation.${table} WHERE tenant_id = '${TENANT}' AND ${where}`)))[0]!.n;
}

async function seedPerson(profileId: string): Promise<void> {
  const recId = randomUUID();
  await q(sql`INSERT INTO recommendation.recommendations (id, tenant_id, profile_id, recommendation_type, score, created_by, updated_by)
    VALUES (${recId}, ${TENANT}, ${profileId}, 'cross_sell', 0.9, ${ACTOR}, ${ACTOR})`);
  await q(sql`INSERT INTO recommendation.recommendation_feedback (tenant_id, recommendation_id, action, reason, reason_text, created_by, updated_by)
    VALUES (${TENANT}, ${recId}, 'rejected', 'not interested', 'I just lost my job', ${ACTOR}, ${ACTOR})`);
  await q(sql`INSERT INTO recommendation.collateral_links (tenant_id, recommendation_id, collateral_type, collateral_ref, title, created_by, updated_by)
    VALUES (${TENANT}, ${recId}, 'brochure', 'doc-1', 'Plan brochure', ${ACTOR}, ${ACTOR})`);
  await q(sql`INSERT INTO recommendation.predictive_scores (tenant_id, subject_type, subject_id, model_type, score, created_by, updated_by)
    VALUES (${TENANT}, 'profile', ${profileId}, 'churn', 0.4, ${ACTOR}, ${ACTOR})`);
  await q(sql`INSERT INTO recommendation.cross_sell_exposures (tenant_id, campaign_key, subject_id, cohort, created_by, updated_by)
    VALUES (${TENANT}, 'camp-1', ${profileId}, 'treatment', ${ACTOR}, ${ACTOR})`);
  await q(sql`INSERT INTO recommendation.cross_sell_attributions (tenant_id, campaign_key, subject_id, recommendation_id, outcome_type, outcome_ref, currency, cohort, attribution_model, occurred_at, created_by, updated_by)
    VALUES (${TENANT}, 'camp-1', ${profileId}, ${recId}, 'policy', ${'POL-' + profileId}, 'INR', 'treatment', 'last_touch', now(), ${ACTOR}, ${ACTOR})`);
}

describe("DEF-04 recommendation purge on cdp.profile.erased (real DB)", () => {
  it("consumes the exact topic cdp-service publishes", () => {
    expect(CONSUMED_EVENTS.profileErased).toBe("cdp.profile.erased");
  });

  it("purges the data principal's recommendation data and leaves everyone else's", async () => {
    const subject = randomUUID();
    const bystander = randomUUID();
    const account = randomUUID();
    await seedPerson(subject);
    await seedPerson(bystander);
    // An account-level row is not about a person and must survive.
    await q(sql`INSERT INTO recommendation.health_scores (tenant_id, account_id, score, created_by, updated_by) VALUES (${TENANT}, ${account}, 70, ${ACTOR}, ${ACTOR})`);

    const dsarId = randomUUID();
    await runWithTenant(TENANT, () => handleProfileErased(env({ dsarId, profileId: subject })));

    expect(await n("recommendations", `profile_id = '${subject}'`)).toBe(0);
    expect(await n("predictive_scores", `subject_id = '${subject}'`)).toBe(0);
    expect(await n("cross_sell_exposures", `subject_id = '${subject}'`)).toBe(0);
    expect(await n("cross_sell_attributions", `subject_id = '${subject}'`)).toBe(0);
    // Exactly one person's rows remain in each table (feedback/collateral go with their recommendation).
    for (const t of ["recommendations", "recommendation_feedback", "collateral_links", "predictive_scores", "cross_sell_exposures", "cross_sell_attributions"]) {
      expect(await n(t), t).toBe(1);
    }
    expect(await n("health_scores")).toBe(1);

    const audit = await q<{ payload: Record<string, unknown> }>(
      sql.raw(`SELECT payload FROM _outbox.messages WHERE tenant_id = '${TENANT}' AND topic = 'audit.event.record'`));
    const rec = audit.map((a) => a.payload).find((pl) => pl["action"] === "recommendation.erase_data_principal")!;
    expect(rec["resourceId"]).toBe(dsarId);
    expect(JSON.stringify(rec)).not.toContain(subject);

    // Idempotent re-delivery.
    await runWithTenant(TENANT, () => handleProfileErased(env({ dsarId, profileId: subject })));
    expect(await n("recommendations")).toBe(1);
  });

  it("a malformed payload is skipped without throwing", async () => {
    await expect(runWithTenant(TENANT, () => handleProfileErased(env({ profileId: "x" })))).resolves.toBeUndefined();
  });

  it("is subscribed on the queue under the consumed topic", async () => {
    const queue = new MemoryQueue();
    registerErasureConsumers(queue);
    await queue.start();
    const subject = randomUUID();
    await seedPerson(subject);
    await queue.publish(CONSUMED_EVENTS.profileErased, env({ dsarId: randomUUID(), profileId: subject }));
    await queue.drain();
    expect(await n("recommendations", `profile_id = '${subject}'`)).toBe(0);
    await queue.stop();
  });
});
