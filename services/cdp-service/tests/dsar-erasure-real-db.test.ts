/**
 * DEF-04: DPDP erasure against a real Postgres (no mocks). The profile row used to survive
 * with its attributes and the event store was never touched, yet the request was reported
 * done. This drives the real raise + complete handlers through the cdp_svc role (RLS on)
 * and asserts that nothing identifying the data principal is left, that a bystander is
 * untouched, that the downstream `cdp.profile.erased` event is emitted, and that
 * `completed` is only reported after a verified sweep.
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import type { CommandEnvelope } from "@civitasone/queue";
import { db } from "../src/shared/db.js";
import { handleRaiseDsar, handleCompleteDsar } from "../src/modules/dsar/consumer.js";
import { COMMANDS, EVENTS } from "../src/topics.js";

const TENANT = randomUUID();
const ACTOR = randomUUID();

function env(type: string, payload: Record<string, unknown>): CommandEnvelope<unknown> {
  return {
    messageId: randomUUID(), type, tenantId: TENANT, actorId: ACTOR,
    correlationId: randomUUID(), schemaVersion: "1.0", payload,
  } as CommandEnvelope<unknown>;
}

async function q<T = Record<string, unknown>>(text: ReturnType<typeof sql>): Promise<T[]> {
  return runWithTenant(TENANT, () => db.transaction(async (tx) => {
    const r = await tx.execute(text);
    return r as unknown as T[];
  }));
}

async function run(text: ReturnType<typeof sql>): Promise<void> {
  await q(text);
}

async function countOf(table: string, where: string): Promise<number> {
  const r = await q<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = '${TENANT}' AND ${where}`));
  return r[0]!.n;
}

async function seedProfile(attrs: Record<string, unknown>, type = "individual", merged: string[] = []): Promise<string> {
  const id = randomUUID();
  await run(sql`INSERT INTO cdp.profiles (id, tenant_id, profile_type, attributes, source_lineage, merged_from_ids, created_by, updated_by)
    VALUES (${id}, ${TENANT}, ${type}, ${JSON.stringify(attrs)}::jsonb,
            ${JSON.stringify([{ source: "crm", sourceId: "c1", timestamp: "2026-01-01T00:00:00Z" }])}::jsonb,
            ${JSON.stringify(merged)}::jsonb, ${ACTOR}, ${ACTOR})`);
  return id;
}

async function seedEvent(profileId: string): Promise<void> {
  await run(sql`INSERT INTO cdp.event_store (tenant_id, profile_id, event_type, payload, occurred_at, created_by, updated_by)
    VALUES (${TENANT}, ${profileId}, 'page_view', ${JSON.stringify({ page: "/home", ip: "10.0.0.1" })}::jsonb, now(), ${ACTOR}, ${ACTOR})`);
}

describe("DEF-04 cdp DSAR erasure (real DB, no mocks)", () => {
  it("erases profile + events + every derived row, notifies downstream, and only then reports completed", async () => {
    const loser = await seedProfile({ name: "Asha (old record)" }, "merged");
    const shell = await seedProfile({}, "merged");
    const subject = await seedProfile({ name: "Asha Verma", email: "asha@example.in" }, "individual", [loser]);
    const bystander = await seedProfile({ name: "Bystander" });
    const other = await seedProfile({ name: "Other" });
    const segment = randomUUID();

    for (const id of [subject, loser, shell, bystander]) await seedEvent(id);
    await run(sql`INSERT INTO cdp.identity_graph (tenant_id, profile_id, identifier_type, identifier_hash, created_by, updated_by)
      VALUES (${TENANT}, ${subject}, 'email', 'h-subject', ${ACTOR}, ${ACTOR}), (${TENANT}, ${bystander}, 'email', 'h-bystander', ${ACTOR}, ${ACTOR})`);
    await run(sql`INSERT INTO cdp.device_tokens (tenant_id, profile_id, device_token)
      VALUES (${TENANT}, ${subject}, 'tok-subject')`);
    await run(sql`INSERT INTO cdp.profile_name_keys (tenant_id, profile_id, name_normalized, phonetic_key, created_by, updated_by)
      VALUES (${TENANT}, ${subject}, 'asha verma', 'A215', ${ACTOR}, ${ACTOR}), (${TENANT}, ${bystander}, 'bystander', 'B323', ${ACTOR}, ${ACTOR})`);
    await run(sql`INSERT INTO cdp.profile_scores (tenant_id, profile_id, score_type, score)
      VALUES (${TENANT}, ${subject}, 'churn', 0.5)`);
    await run(sql`INSERT INTO cdp.anonymous_visitors (tenant_id, visitor_key_hash, anonymous_profile_id, merged_into_profile_id, status, merged_at, created_by, updated_by)
      VALUES (${TENANT}, 'vk-subject', ${shell}, ${subject}, 'merged', now(), ${ACTOR}, ${ACTOR})`);
    await run(sql`INSERT INTO cdp.merge_queue (tenant_id, source_profile_id, target_profile_id, confidence, match_reason, created_by, updated_by)
      VALUES (${TENANT}, ${other}, ${subject}, 0.8, 'name match Asha Verma', ${ACTOR}, ${ACTOR})`);
    await run(sql`INSERT INTO cdp.segments (id, tenant_id, name, created_by, updated_by) VALUES (${segment}, ${TENANT}, 'All', ${ACTOR}, ${ACTOR})`);
    await run(sql`INSERT INTO cdp.segment_memberships (tenant_id, segment_id, profile_id)
      VALUES (${TENANT}, ${segment}, ${subject})`);

    const dsarId = randomUUID();
    await runWithTenant(TENANT, () => handleRaiseDsar(env(COMMANDS.raiseDsar, { dsarId, profileId: subject, requestType: "erasure", reason: "I am Asha Verma, please delete my data" })));

    const all = [subject, loser, shell];
    const ids = all.map((i) => `'${i}'`).join(",");
    expect(await countOf("cdp.event_store", `profile_id IN (${ids})`)).toBe(0);
    expect(await countOf("cdp.identity_graph", `profile_id IN (${ids})`)).toBe(0);
    expect(await countOf("cdp.device_tokens", `profile_id IN (${ids})`)).toBe(0);
    expect(await countOf("cdp.profile_name_keys", `profile_id IN (${ids})`)).toBe(0);
    expect(await countOf("cdp.profile_scores", `profile_id IN (${ids})`)).toBe(0);
    expect(await countOf("cdp.anonymous_visitors", `anonymous_profile_id IN (${ids}) AND visitor_key_hash NOT LIKE 'erased:%'`)).toBe(0);
    expect(await countOf("cdp.merge_queue", `decision_reason IS NOT NULL AND (target_profile_id IN (${ids}) OR source_profile_id IN (${ids}))`)).toBe(0);
    expect(await countOf("cdp.merge_queue", `target_profile_id IN (${ids}) OR source_profile_id IN (${ids})`)).toBe(0);
    expect(await countOf("cdp.segment_memberships", `profile_id IN (${ids})`)).toBe(0);

    const rows = await q<{ id: string; profile_type: string; attributes: unknown; source_lineage: unknown }>(
      sql.raw(`SELECT id, profile_type, attributes, source_lineage FROM cdp.profiles WHERE tenant_id = '${TENANT}' AND id IN (${ids})`));
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.profile_type).toBe("erased");
      expect(r.attributes).toEqual({});
      expect(r.source_lineage).toEqual([]);
    }

    // The bystander is untouched.
    expect(await countOf("cdp.event_store", `profile_id = '${bystander}'`)).toBe(1);
    expect(await countOf("cdp.identity_graph", `profile_id = '${bystander}'`)).toBe(1);
    expect(await countOf("cdp.profile_name_keys", `profile_id = '${bystander}'`)).toBe(1);
    const by = await q<{ attributes: { name: string }; profile_type: string }>(
      sql.raw(`SELECT attributes, profile_type FROM cdp.profiles WHERE id = '${bystander}'`));
    expect(by[0]!.attributes.name).toBe("Bystander");
    expect(by[0]!.profile_type).toBe("individual");

    // Downstream is told, and the request is in_progress (not yet reported done).
    const erased = await q<{ payload: { dsarId: string; profileId: string } }>(
      sql.raw(`SELECT payload FROM _outbox.messages WHERE tenant_id = '${TENANT}' AND topic = '${EVENTS.profileErased}'`));
    expect(erased).toHaveLength(1);
    expect(erased[0]!.payload.profileId).toBe(subject);
    expect(erased[0]!.payload.dsarId).toBe(dsarId);
    expect((await q<{ status: string }>(sql.raw(`SELECT status FROM cdp.dsar_requests WHERE id = '${dsarId}'`)))[0]!.status).toBe("in_progress");

    // A straggler ingest that lands after the raise is swept before completion is reported.
    await seedEvent(subject);
    expect(await countOf("cdp.event_store", `profile_id = '${subject}'`)).toBe(1);
    await runWithTenant(TENANT, () => handleCompleteDsar(env(COMMANDS.completeDsar, { dsarId, version: 2 })));
    expect(await countOf("cdp.event_store", `profile_id = '${subject}'`)).toBe(0);
    const done = (await q<{ status: string }>(sql.raw(`SELECT status FROM cdp.dsar_requests WHERE id = '${dsarId}'`)))[0]!.status;
    expect(done).toBe("completed");
    const reason = (await q<{ reason: string | null }>(sql.raw(`SELECT reason FROM cdp.dsar_requests WHERE id = '${dsarId}'`)))[0]!.reason;
    expect(reason).toBeNull();
    const erasedAfter = await q(sql.raw(`SELECT 1 FROM _outbox.messages WHERE tenant_id = '${TENANT}' AND topic = '${EVENTS.profileErased}'`));
    expect(erasedAfter).toHaveLength(2);
  });

  it("rectification and access never destroy the profile", async () => {
    const p = await seedProfile({ name: "Keep Me" });
    await seedEvent(p);
    for (const requestType of ["rectification", "access"]) {
      await runWithTenant(TENANT, () => handleRaiseDsar(env(COMMANDS.raiseDsar, { dsarId: randomUUID(), profileId: p, requestType })));
    }
    expect(await countOf("cdp.event_store", `profile_id = '${p}'`)).toBe(1);
    const r = await q<{ attributes: { name: string }; profile_type: string }>(
      sql.raw(`SELECT attributes, profile_type FROM cdp.profiles WHERE id = '${p}'`));
    expect(r[0]!.attributes.name).toBe("Keep Me");
    expect(r[0]!.profile_type).toBe("individual");
  });

  it("transitive stitch S -> B -> A: erasing A anonymises S and deletes S's events; completion re-derives the same scope", async () => {
    const S = await seedProfile({ device: "shell-S" }, "merged");
    const B = await seedProfile({ name: "Known B" }, "merged", [S]);
    const A = await seedProfile({ name: "Golden A" }, "individual", [B]);
    const bystander = await seedProfile({ name: "Not Involved" });
    for (const id of [S, B, A, bystander]) await seedEvent(id);
    // S's visitor row still points at B (a later B -> A merge never re-points it).
    await run(sql`INSERT INTO cdp.anonymous_visitors (tenant_id, visitor_key_hash, anonymous_profile_id, merged_into_profile_id, status, merged_at, created_by, updated_by)
      VALUES (${TENANT}, 'vk-chain-S', ${S}, ${B}, 'merged', now(), ${ACTOR}, ${ACTOR})`);

    const dsarId = randomUUID();
    await runWithTenant(TENANT, () => handleRaiseDsar(env(COMMANDS.raiseDsar, { dsarId, profileId: A, requestType: "erasure" })));

    const ids = [S, B, A].map((i) => `'${i}'`).join(",");
    expect(await countOf("cdp.event_store", `profile_id IN (${ids})`)).toBe(0);
    const rows = await q<{ profile_type: string; attributes: unknown }>(
      sql.raw(`SELECT profile_type, attributes FROM cdp.profiles WHERE tenant_id = '${TENANT}' AND id IN (${ids})`));
    expect(rows).toHaveLength(3);
    for (const r of rows) { expect(r.profile_type).toBe("erased"); expect(r.attributes).toEqual({}); }
    expect(await countOf("cdp.anonymous_visitors", "visitor_key_hash = 'vk-chain-S'")).toBe(0);

    // A straggler event on the shell: only a sweep that can still find S (visitor row survives) removes it.
    await seedEvent(S);
    await runWithTenant(TENANT, () => handleCompleteDsar(env(COMMANDS.completeDsar, { dsarId, version: 2 })));
    expect(await countOf("cdp.event_store", `profile_id = '${S}'`)).toBe(0);
    expect((await q<{ status: string }>(sql.raw(`SELECT status FROM cdp.dsar_requests WHERE id = '${dsarId}'`)))[0]!.status).toBe("completed");

    expect(await countOf("cdp.event_store", `profile_id = '${bystander}'`)).toBe(1);
    const by = await q<{ attributes: { name: string } }>(sql.raw(`SELECT attributes FROM cdp.profiles WHERE id = '${bystander}'`));
    expect(by[0]!.attributes.name).toBe("Not Involved");
  });
});
