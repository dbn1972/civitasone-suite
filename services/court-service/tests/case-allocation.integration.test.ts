/**
 * Case Allocation (§16) — REAL Postgres (RLS under the non-superuser court_svc role), the REAL
 * consumers wired onto the app's SHARED queue, real routes. Mirrors limitation-sla.integration.test.ts.
 *
 * Proves: FORCE-RLS on all 5 tables; each allocation method end-to-end; every decision is logged
 * (method, inputs, candidate evaluation, seed/draw/sequence, result, who/when) in an append-only,
 * hash-chained table; random draws are reproducible from the logged seed; manual-with-approval is
 * maker-checker (403 for the proposer); transfer order; recusal → re-allocation; conflict-of-interest
 * rules; tenant-configured method allow-list (§47); optimistic locking (409).
 *
 * The decision table is append-only by design (trigger), so this test does not delete what it writes:
 * it uses fresh random tenants/cases per run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { subscribeConsumers } from "../src/worker.js";
import { drawIndex } from "../src/modules/case-allocation/domain.js";
import { drainAllQueues } from "../../../vitest.drain";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();
const T2 = randomUUID(); // tenant with a restricted allocation_rule
const OTHER = randomUUID();
const REGISTRAR = randomUUID(); // allocator / maker
const JUDGE = randomUUID();     // checker / transfer authority
const COURT = randomUUID();     // District & Sessions Court, Jaipur
const COURT_JODHPUR = randomUUID();
const BENCH = randomUUID();

// Officers (ids only — the officer module is a separate branch). Sorted ids decide round-robin order.
const [OFF_A, OFF_B, OFF_C] = [randomUUID(), randomUUID(), randomUUID()].sort() as [string, string, string];
const PARTY_RAMESH = randomUUID();

const hdr = (actor: string, roles: string[], tid = T) => ({
  authorization: `Bearer ${signToken({ sub: actor, tid, roles, sid: "s-alloc" }, SECRET, 3600)}`,
  "x-tenant-id": tid, "content-type": "application/json",
});
const registrar = () => hdr(REGISTRAR, ["registrar"]);
const judge = () => hdr(JUDGE, ["judge"]);

let app: FastifyInstance;

async function asTenant<R>(tid: string, fn: (sql: typeof sqlClient) => Promise<R>): Promise<R> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${tid}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<R>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rows = async (tid: string, query: (sql: any) => Promise<any[]>): Promise<any[]> => asTenant(tid, (sql) => query(sql));

const newCase = async (tid: string, cnr: string, caseType = "CIVIL_SUIT", courtId = COURT): Promise<string> => {
  const id = randomUUID();
  await asTenant(tid, (sql) => sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date, court_id)
    VALUES (${id}, ${tid}, ${cnr}, ${caseType}, 'filed', 'filed', 'Ramesh Meena vs. Rajasthan Housing Board', '2026-12-15', ${courtId})`);
  return id;
};

const cand = (officerId: string, o: Record<string, unknown> = {}) => ({
  officerId, courtId: COURT, benchId: BENCH, active: true, currentWorkload: 10, ...o,
});

const allocate = (caseId: string, body: Record<string, unknown>, headers = registrar()) =>
  app.inject({ method: "POST", url: "/v1/court/allocations", headers, payload: { caseId, ...body } });

const activeAlloc = async (tid: string, caseId: string) =>
  (await rows(tid, (sql) => sql`SELECT * FROM court.court_case_allocation WHERE case_id = ${caseId} AND status IN ('pending_approval','allocated')`))[0];
const decisions = async (tid: string, caseId: string) =>
  rows(tid, (sql) => sql`SELECT * FROM court.court_allocation_decision WHERE case_id = ${caseId} ORDER BY case_seq`);
const events = async (tid: string, topic: string) =>
  rows(tid, (sql) => sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${tid} AND topic = ${topic}`);

beforeAll(async () => {
  app = await buildApp();
  // Wire the REAL module consumers onto the app's SHARED queue — the same queue the routes publish to.
  subscribeConsumers();
  await queue.start();
  await asTenant(T, (sql) => sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES
    (${COURT}, ${T}, 'District & Sessions Court, Jaipur', 'district_court'),
    (${COURT_JODHPUR}, ${T}, 'District & Sessions Court, Jodhpur', 'district_court')`);
  // T2: §47 rule — only round_robin and manual_with_approval are permitted; default workload ceiling 20.
  await asTenant(T2, (sql) => sql`INSERT INTO court.config_entries (id, tenant_id, namespace, config_key, value, active)
    VALUES (${randomUUID()}, ${T2}, 'allocation_rule', 'default', '{"enabledMethods":["round_robin","manual_with_approval"],"workloadLimit":20}'::jsonb, true)`);
});

afterAll(async () => {
  await queue.stop();
  await app.close();
  await sqlClient.end();
});

describe("RLS on the new tables", () => {
  const TABLES = ["court_case_allocation", "court_allocation_decision", "court_allocation_sequence", "court_allocation_recusal", "court_conflict_rule"];
  it("ENABLE + FORCE row level security on all five", async () => {
    const r = await sqlClient`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'court' AND relname = ANY(${TABLES})`;
    expect(r.length).toBe(5);
    for (const row of r) { expect(row.relrowsecurity).toBe(true); expect(row.relforcerowsecurity).toBe(true); }
  });
  it("an UNSET tenant GUC and another tenant both see nothing", async () => {
    const caseId = await newCase(T, "RJJP01-RLS-0000001");
    const res = await allocate(caseId, { method: "workload_balancing", candidates: [cand(OFF_A)] });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect((await sqlClient`SELECT id FROM court.court_case_allocation WHERE case_id = ${caseId}`).length).toBe(0);
    expect((await rows(OTHER, (sql) => sql`SELECT id FROM court.court_case_allocation WHERE case_id = ${caseId}`)).length).toBe(0);
    expect((await rows(T, (sql) => sql`SELECT id FROM court.court_case_allocation WHERE case_id = ${caseId}`)).length).toBe(1);
    const id = (await activeAlloc(T, caseId)).id;
    const cross = await app.inject({ method: "GET", url: `/v1/court/allocations/${id}`, headers: hdr(REGISTRAR, ["registrar"], OTHER) });
    expect(cross.statusCode).toBe(404);
  });
});

describe("automated methods — allocate, log, audit", () => {
  it("territorial jurisdiction: chooses the covering officer and logs method, inputs, evaluation, who/when", async () => {
    const caseId = await newCase(T, "RJJP01-TERR-0000001");
    const res = await allocate(caseId, {
      method: "territorial_jurisdiction", territorialCode: "RJ-JAI",
      candidates: [cand(OFF_A, { territorialCodes: ["RJ-JOD"], courtId: COURT_JODHPUR }), cand(OFF_B, { territorialCodes: ["RJ-JAI"] })],
    });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const a = await activeAlloc(T, caseId);
    expect(a).toMatchObject({ officer_id: OFF_B, status: "allocated", method: "territorial_jurisdiction", allocated_by: REGISTRAR, court_id: COURT });
    const [d] = await decisions(T, caseId);
    expect(d).toMatchObject({ kind: "allocate", method: "territorial_jurisdiction", chosen_officer_id: OFF_B, decided_by: REGISTRAR, case_seq: 1, seed: null });
    expect(Number.isNaN(Date.parse(d.decided_at))).toBe(false);
    expect(d.inputs.facts).toMatchObject({ caseId, caseTypeCode: "CIVIL_SUIT", territorialCode: "RJ-JAI" });
    expect(d.inputs.candidates.map((c: { officerId: string }) => c.officerId)).toEqual([OFF_A, OFF_B].sort());
    expect(d.evaluation.find((e: { officerId: string }) => e.officerId === OFF_A)).toMatchObject({ eligible: false, reasons: ["TERRITORIAL_JURISDICTION_MISMATCH"] });
    expect((await events(T, "court.allocation.allocated")).some((e) => e.payload.caseId === caseId && e.payload.officerId === OFF_B)).toBe(true);
    expect(a.last_decision_id).toBe(d.id);
  });

  it("a second allocation for the same case is refused (409) — one active allocation per case", async () => {
    const caseId = await newCase(T, "RJJP01-DUP-00000001");
    await allocate(caseId, { method: "workload_balancing", candidates: [cand(OFF_A)] });
    await drainAllQueues();
    const again = await allocate(caseId, { method: "workload_balancing", candidates: [cand(OFF_B)] });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("ALLOCATION_ALREADY_EXISTS");
  });

  it("pecuniary value: ₹25,00,000 (250000000 paise) falls in the band above ₹10,00,000", async () => {
    const caseId = await newCase(T, "RJJP01-PECU-0000001");
    const res = await allocate(caseId, {
      method: "pecuniary_value", valuePaise: "250000000",
      candidates: [cand(OFF_A, { maxValuePaise: "100000000" }), cand(OFF_B, { minValuePaise: "100000001" })],
    });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect((await activeAlloc(T, caseId)).officer_id).toBe(OFF_B);
  });

  it("no eligible officer → 422 at the route (nothing queued, nothing written)", async () => {
    const caseId = await newCase(T, "RJJP01-NONE-0000001");
    const res = await allocate(caseId, { method: "case_type", caseTypeCode: "CIVIL_SUIT", candidates: [cand(OFF_A, { caseTypeCodes: ["MOTOR_ACCIDENT_CLAIM"] })] });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("ALLOCATION_NO_ELIGIBLE_CANDIDATE");
    await drainAllQueues();
    expect(await activeAlloc(T, caseId)).toBeUndefined();
  });

  it("round robin: consecutive cases rotate through the officers and each decision logs its pool sequence", async () => {
    const picked: string[] = []; const seqs: number[] = [];
    for (let i = 0; i < 4; i++) {
      const caseId = await newCase(T, `RJJP01-RR-0000000${i}`, "RR_TEST_SUIT");
      const res = await allocate(caseId, { method: "round_robin", candidates: [cand(OFF_C), cand(OFF_A), cand(OFF_B)] });
      expect(res.statusCode).toBe(202);
      await drainAllQueues();
      picked.push((await activeAlloc(T, caseId)).officer_id);
      seqs.push(Number((await decisions(T, caseId))[0].sequence_value));
    }
    expect(seqs).toEqual([0, 1, 2, 3]);
    expect(picked).toEqual([OFF_A, OFF_B, OFF_C, OFF_A]);
  });
});

describe("random allocation is auditable and reproducible", () => {
  it("the seed + drawn index are persisted; the draw re-derives from them; /verify agrees", async () => {
    const caseId = await newCase(T, "RJJP01-RAND-0000001");
    const res = await allocate(caseId, { method: "random", candidates: [cand(OFF_A), cand(OFF_B), cand(OFF_C)] });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const [d] = await decisions(T, caseId);
    expect(d.seed).toMatch(/^[0-9a-f]{32}$/);
    expect(d.draw_index).toBeGreaterThanOrEqual(0);
    const eligible = [OFF_A, OFF_B, OFF_C].sort();
    const re = drawIndex(d.seed, caseId, eligible);
    expect(re.index).toBe(d.draw_index);
    expect(re.digest).toBe(d.draw_digest);
    expect(eligible[re.index]).toBe(d.chosen_officer_id);
    const v = await app.inject({ method: "GET", url: `/v1/court/allocation-decisions/${d.id}/verify`, headers: registrar() });
    expect(v.statusCode).toBe(200);
    expect(v.json()).toMatchObject({ hashOk: true, reproducible: true, recomputedOfficerId: d.chosen_officer_id, seed: d.seed });
  });
  it("a caller-supplied seed is ignored (no seed shopping)", async () => {
    const caseId = await newCase(T, "RJJP01-RAND-0000002");
    await allocate(caseId, { method: "random", seed: "00000000000000000000000000000000", candidates: [cand(OFF_A), cand(OFF_B)] });
    await drainAllQueues();
    expect((await decisions(T, caseId))[0].seed).not.toBe("00000000000000000000000000000000");
  });
});

describe("manual-with-approval is maker-checker", () => {
  let caseId = ""; let allocId = "";
  it("propose → pending_approval; NO allocated event yet", async () => {
    caseId = await newCase(T, "RJJP01-MAN-00000001");
    const res = await allocate(caseId, { method: "manual_with_approval", manualOfficerId: OFF_C, candidates: [cand(OFF_A), cand(OFF_C, { currentWorkload: 90, workloadLimit: 60 })] });
    expect(res.statusCode).toBe(202);
    allocId = res.json().allocationId;
    await drainAllQueues();
    const a = await activeAlloc(T, caseId);
    expect(a).toMatchObject({ id: allocId, status: "pending_approval", officer_id: OFF_C, allocated_by: REGISTRAR, version: 1 });
    expect((await decisions(T, caseId))[0]).toMatchObject({ kind: "propose" });
    expect((await events(T, "court.allocation.allocated")).some((e) => e.payload.caseId === caseId)).toBe(false);
  });
  it("the proposer cannot approve their own allocation (403 MAKER_CHECKER_VIOLATION)", async () => {
    const res = await app.inject({ method: "POST", url: `/v1/court/allocations/${allocId}/decision`, headers: hdr(REGISTRAR, ["registrar", "court_admin"]), payload: { decision: "approve", expectedVersion: 1 } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("MAKER_CHECKER_VIOLATION");
    await drainAllQueues();
    expect((await activeAlloc(T, caseId)).status).toBe("pending_approval");
  });
  it("an uppercase-cased token subject for the proposer is still refused (403)", async () => {
    const res = await app.inject({ method: "POST", url: `/v1/court/allocations/${allocId}/decision`, headers: hdr(REGISTRAR.toUpperCase(), ["registrar", "court_admin"]), payload: { decision: "approve", expectedVersion: 1 } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("MAKER_CHECKER_VIOLATION");
  });
  it("a stale expectedVersion is a 409", async () => {
    const res = await app.inject({ method: "POST", url: `/v1/court/allocations/${allocId}/decision`, headers: judge(), payload: { decision: "approve", expectedVersion: 7 } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("ALLOCATION_VERSION_CONFLICT");
  });
  it("a different authorised user approves → allocated, approver + decision logged, allocated event emitted", async () => {
    const res = await app.inject({ method: "POST", url: `/v1/court/allocations/${allocId}/decision`, headers: judge(), payload: { decision: "approve", remarks: "Officer has the relevant tenancy bench experience", expectedVersion: 1 } });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const a = await activeAlloc(T, caseId);
    expect(a).toMatchObject({ status: "allocated", approved_by: JUDGE, version: 2 });
    const ds = await decisions(T, caseId);
    expect(ds.map((d) => d.kind)).toEqual(["propose", "approve"]);
    expect(ds[1]).toMatchObject({ decided_by: JUDGE, chosen_officer_id: OFF_C });
    expect((await events(T, "court.allocation.allocated")).some((e) => e.payload.caseId === caseId && e.payload.kind === "manual_approved")).toBe(true);
  });
  it("rejection ends the proposal and frees the case for a fresh allocation", async () => {
    const c2 = await newCase(T, "RJJP01-MAN-00000002");
    const p = await allocate(c2, { method: "manual_with_approval", manualOfficerId: OFF_A, candidates: [cand(OFF_A)] });
    await drainAllQueues();
    const rj = await app.inject({ method: "POST", url: `/v1/court/allocations/${p.json().allocationId}/decision`, headers: judge(), payload: { decision: "reject", remarks: "Officer is on leave", expectedVersion: 1 } });
    expect(rj.statusCode).toBe(202);
    await drainAllQueues();
    expect(await activeAlloc(T, c2)).toBeUndefined();
    const again = await allocate(c2, { method: "workload_balancing", candidates: [cand(OFF_B)] });
    expect(again.statusCode).toBe(202);
    await drainAllQueues();
    expect((await activeAlloc(T, c2)).officer_id).toBe(OFF_B);
  });
});

describe("conflict-of-interest rule", () => {
  it("a declared party conflict excludes the officer from automated allocation", async () => {
    const decl = await app.inject({ method: "POST", url: "/v1/court/allocation-conflicts", headers: judge(), payload: {
      officerId: OFF_A, subjectKind: "party", subjectRef: PARTY_RAMESH, reason: "Officer is a relative of the petitioner",
    } });
    expect(decl.statusCode).toBe(202);
    await drainAllQueues();
    expect((await events(T, "court.allocation.conflict_declared")).some((e) => e.payload.officerId === OFF_A && e.payload.action === "declared")).toBe(true);

    const caseId = await newCase(T, "RJJP01-COI-00000001");
    const res = await allocate(caseId, { method: "workload_balancing", partyIds: [PARTY_RAMESH],
      candidates: [cand(OFF_A, { currentWorkload: 1 }), cand(OFF_B, { currentWorkload: 30 })] });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect((await activeAlloc(T, caseId)).officer_id).toBe(OFF_B);
    const [d] = await decisions(T, caseId);
    expect(d.evaluation.find((e: { officerId: string }) => e.officerId === OFF_A)).toMatchObject({ eligible: false, reasons: ["CONFLICT_OF_INTEREST"] });
    expect(d.inputs.exclusions.conflictRules[0]).toMatchObject({ officerId: OFF_A, subjectKind: "party", subjectRef: PARTY_RAMESH });
  });
  it("withdrawing the rule re-admits the officer", async () => {
    const [rule] = await rows(T, (sql) => sql`SELECT id, version FROM court.court_conflict_rule WHERE officer_id = ${OFF_A} AND active`);
    const w = await app.inject({ method: "POST", url: `/v1/court/allocation-conflicts/${rule.id}/withdraw`, headers: judge(), payload: { expectedVersion: rule.version } });
    expect(w.statusCode).toBe(202);
    await drainAllQueues();
    const caseId = await newCase(T, "RJJP01-COI-00000002");
    await allocate(caseId, { method: "workload_balancing", partyIds: [PARTY_RAMESH], candidates: [cand(OFF_A, { currentWorkload: 1 }), cand(OFF_B, { currentWorkload: 30 })] });
    await drainAllQueues();
    expect((await activeAlloc(T, caseId)).officer_id).toBe(OFF_A);
  });
});

describe("hard blocks: casing, server-sourced parties, case row wins, provenance", () => {
  it("an UPPERCASE conflicted officer in the candidate list is still excluded; uppercase duplicates are rejected", async () => {
    const RELATIVE = randomUUID(); const BLOCKED = randomUUID(); const OK = randomUUID();
    await app.inject({ method: "POST", url: "/v1/court/allocation-conflicts", headers: judge(), payload: { officerId: BLOCKED, subjectKind: "party", subjectRef: RELATIVE, reason: "Brother-in-law of the respondent" } });
    await drainAllQueues();
    const caseId = await newCase(T, "RJJP01-CASE-0000001");
    const res = await allocate(caseId, { method: "workload_balancing", partyIds: [RELATIVE.toUpperCase()],
      candidates: [cand(BLOCKED.toUpperCase(), { currentWorkload: 1 }), cand(OK, { currentWorkload: 50 })] });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect((await activeAlloc(T, caseId)).officer_id).toBe(OK);
    const dup = await allocate(await newCase(T, "RJJP01-CASE-0000002"), { method: "random", candidates: [cand(OFF_A), cand(OFF_A.toUpperCase())] });
    expect(dup.statusCode).toBe(400);
  });

  it("a party conflict is enforced from the case's OWN party rows even when the caller omits partyIds", async () => {
    const PARTY_ROW = randomUUID(); const BLOCKED = randomUUID(); const OK = randomUUID();
    const caseId = await newCase(T, "RJJP01-CASE-0000003");
    await asTenant(T, (sql) => sql`INSERT INTO court.case_parties (id, tenant_id, case_id, party_role) VALUES (${PARTY_ROW}, ${T}, ${caseId}, 'petitioner')`);
    await app.inject({ method: "POST", url: "/v1/court/allocation-conflicts", headers: judge(), payload: { officerId: BLOCKED, subjectKind: "party", subjectRef: PARTY_ROW, reason: "Former client of the officer" } });
    await drainAllQueues();
    const res = await allocate(caseId, { method: "workload_balancing", candidates: [cand(BLOCKED, { currentWorkload: 1 }), cand(OK, { currentWorkload: 50 })] });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect((await activeAlloc(T, caseId)).officer_id).toBe(OK);
    const [d] = await decisions(T, caseId);
    expect(d.inputs.facts.partyIds).toContain(PARTY_ROW);
    expect(d.inputs.factsProvenance).toMatchObject({ partyIds: "server_sourced_case_parties_union_caller_supplied", advocateIds: "caller_supplied_unverified", conflictCheckComplete: true });
  });

  it("an advocate-kind rule that could not be evaluated (no advocateIds) is FLAGGED on the decision, not passed as clean", async () => {
    const ADV = randomUUID(); const A1 = randomUUID(); const A2 = randomUUID();
    await app.inject({ method: "POST", url: "/v1/court/allocation-conflicts", headers: judge(), payload: { officerId: A1, subjectKind: "advocate", subjectRef: ADV, reason: "Appeared with the advocate as co-counsel" } });
    await drainAllQueues();
    const caseId = await newCase(T, "RJJP01-CASE-0000004");
    await allocate(caseId, { method: "workload_balancing", candidates: [cand(A1, { currentWorkload: 1 }), cand(A2, { currentWorkload: 5 })] });
    await drainAllQueues();
    const [d] = await decisions(T, caseId);
    expect(d.inputs.factsProvenance).toMatchObject({ advocateConflictRulesUnevaluable: 1, conflictCheckComplete: false });
    const view = await app.inject({ method: "GET", url: `/v1/court/allocations/${(await activeAlloc(T, caseId)).id}`, headers: registrar() });
    expect(view.json().conflictCheckComplete).toBe(false);
    expect((await events(T, "court.allocation.allocated")).some((e) => e.payload.caseId === caseId && e.payload.conflictCheckComplete === false)).toBe(true);
    const caseId2 = await newCase(T, "RJJP01-CASE-0000005");
    await allocate(caseId2, { method: "workload_balancing", advocateIds: [ADV.toUpperCase()], candidates: [cand(A1, { currentWorkload: 1 }), cand(A2, { currentWorkload: 5 })] });
    await drainAllQueues();
    expect((await activeAlloc(T, caseId2)).officer_id).toBe(A2);
  });

  it("the case row's case type wins over a caller-supplied caseTypeCode", async () => {
    const caseId = await newCase(T, "RJJP01-CASE-0000006", "CIVIL_SUIT");
    await allocate(caseId, { method: "workload_balancing", caseTypeCode: "OTHER_TYPE", candidates: [cand(OFF_A)] });
    await drainAllQueues();
    expect((await decisions(T, caseId))[0].inputs.facts.caseTypeCode).toBe("CIVIL_SUIT");
  });

  it("a transfer to an UPPERCASE recused officer is refused", async () => {
    const caseId = await newCase(T, "RJJP01-CASE-0000007");
    const r = await allocate(caseId, { method: "workload_balancing", candidates: [cand(OFF_A, { currentWorkload: 1 }), cand(OFF_B, { currentWorkload: 2 })] });
    await drainAllQueues();
    await app.inject({ method: "POST", url: `/v1/court/allocations/${r.json().allocationId}/recuse`, headers: judge(), payload: {
      reason: "Prior association", method: "workload_balancing", expectedVersion: 1, candidates: [cand(OFF_A), cand(OFF_B)] } });
    await drainAllQueues();
    const cur = await activeAlloc(T, caseId);
    expect(cur.officer_id).toBe(OFF_B);
    const res = await app.inject({ method: "POST", url: `/v1/court/allocations/${cur.id}/transfer`, headers: judge(), payload: {
      toOfficerId: OFF_A.toUpperCase(), reason: "rebalance", orderRef: "Order 9", expectedVersion: cur.version } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("ALLOCATION_CONFLICT_OF_INTEREST");
  });
});

describe("transfer order", () => {
  let caseId = ""; let allocId = "";
  it("reassigns to another court/officer with reason + authorising order, superseding the old allocation", async () => {
    caseId = await newCase(T, "RJJP01-XFER-0000001");
    const r = await allocate(caseId, { method: "workload_balancing", candidates: [cand(OFF_A, { currentWorkload: 1 }), cand(OFF_B)] });
    allocId = r.json().allocationId;
    await drainAllQueues();
    const res = await app.inject({ method: "POST", url: `/v1/court/allocations/${allocId}/transfer`, headers: judge(), payload: {
      toOfficerId: OFF_C, toCourtId: COURT_JODHPUR, reason: "Transferred on administrative grounds", orderRef: "Rajasthan HC Admin Order No. 114/2026-27 dt. 20-12-2026", expectedVersion: 1,
    } });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const old = (await rows(T, (sql) => sql`SELECT * FROM court.court_case_allocation WHERE id = ${allocId}`))[0];
    expect(old).toMatchObject({ status: "superseded", superseded_reason: "transferred" });
    const now = await activeAlloc(T, caseId);
    expect(now).toMatchObject({ officer_id: OFF_C, court_id: COURT_JODHPUR, method: "transfer_order", supersedes_id: allocId, status: "allocated" });
    expect(now.order_ref).toContain("114/2026-27");
    const ds = await decisions(T, caseId);
    expect(ds.map((d) => d.kind)).toEqual(["allocate", "transfer"]);
    expect(ds[1].prev_hash).toBe(ds[0].decision_hash);
    expect((await events(T, "court.allocation.transferred")).some((e) => e.payload.caseId === caseId && e.payload.toOfficerId === OFF_C)).toBe(true);
  });
  it("a stale expectedVersion → 409; an already-superseded allocation → 422", async () => {
    const stale = await app.inject({ method: "POST", url: `/v1/court/allocations/${allocId}/transfer`, headers: judge(), payload: {
      toOfficerId: OFF_B, reason: "again", orderRef: "Order 2", expectedVersion: 1 } });
    expect(stale.statusCode).toBe(409);
    const cur = await activeAlloc(T, caseId);
    expect(cur.version).toBe(1);
    const same = await app.inject({ method: "POST", url: `/v1/court/allocations/${cur.id}/transfer`, headers: judge(), payload: {
      toOfficerId: OFF_C, reason: "no-op", orderRef: "Order 3", expectedVersion: 1 } });
    expect(same.statusCode).toBe(422);
  });
  it("a conflicted target officer is refused (422)", async () => {
    await app.inject({ method: "POST", url: "/v1/court/allocation-conflicts", headers: judge(), payload: {
      officerId: OFF_B, subjectKind: "case", subjectRef: caseId, reason: "Appeared as counsel in this matter before elevation" } });
    await drainAllQueues();
    const cur = await activeAlloc(T, caseId);
    const res = await app.inject({ method: "POST", url: `/v1/court/allocations/${cur.id}/transfer`, headers: judge(), payload: {
      toOfficerId: OFF_B, reason: "rebalancing", orderRef: "Order 4", expectedVersion: cur.version } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("ALLOCATION_CONFLICT_OF_INTEREST");
  });
});

describe("recusal → re-allocation", () => {
  it("the recused officer is excluded from the re-draw; the recusal and the new allocation are logged and chained", async () => {
    const caseId = await newCase(T, "RJJP01-RECU-0000001");
    const r = await allocate(caseId, { method: "workload_balancing", candidates: [cand(OFF_A, { currentWorkload: 1 }), cand(OFF_B, { currentWorkload: 2 }), cand(OFF_C, { currentWorkload: 3 })] });
    const allocId = r.json().allocationId;
    await drainAllQueues();
    expect((await activeAlloc(T, caseId)).officer_id).toBe(OFF_A);
    const res = await app.inject({ method: "POST", url: `/v1/court/allocations/${allocId}/recuse`, headers: judge(), payload: {
      officerId: OFF_A, reason: "Acquainted with the respondent's counsel", method: "workload_balancing", expectedVersion: 1,
      candidates: [cand(OFF_A, { currentWorkload: 1 }), cand(OFF_B, { currentWorkload: 2 }), cand(OFF_C, { currentWorkload: 3 })],
    } });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect((await activeAlloc(T, caseId))).toMatchObject({ officer_id: OFF_B, supersedes_id: allocId });
    expect((await rows(T, (sql) => sql`SELECT status, superseded_reason FROM court.court_case_allocation WHERE id = ${allocId}`))[0]).toEqual({ status: "superseded", superseded_reason: "recused" });
    const rec = await rows(T, (sql) => sql`SELECT officer_id, declared_by FROM court.court_allocation_recusal WHERE case_id = ${caseId}`);
    expect(rec).toEqual([{ officer_id: OFF_A, declared_by: JUDGE }]);
    const ds = await decisions(T, caseId);
    expect(ds.map((d) => d.kind)).toEqual(["allocate", "reallocate"]);
    expect(ds[1].inputs.exclusions.recusedOfficerIds).toEqual([OFF_A]);
    expect(ds[1].evaluation.find((e: { officerId: string }) => e.officerId === OFF_A).reasons).toEqual(["RECUSED_FROM_CASE"]);
    expect((await events(T, "court.allocation.recused")).some((e) => e.payload.caseId === caseId && e.payload.officerId === OFF_A)).toBe(true);
    expect((await events(T, "court.allocation.allocated")).some((e) => e.payload.caseId === caseId && e.payload.kind === "reallocated")).toBe(true);

    // The recusal also binds later allocations of this case (e.g. after a transfer chain): OFF_A stays excluded.
    const trail = await app.inject({ method: "GET", url: `/v1/court/cases/${caseId}/allocation-trail`, headers: registrar() });
    expect(trail.statusCode).toBe(200);
    expect(trail.json()).toMatchObject({ caseId });
    expect(trail.json().decisions.length).toBe(2);
    expect(trail.json().recusals.length).toBe(1);
  });
  it("recusing when nobody else is eligible → 422 and nothing changes", async () => {
    const caseId = await newCase(T, "RJJP01-RECU-0000002");
    const r = await allocate(caseId, { method: "workload_balancing", candidates: [cand(OFF_A)] });
    await drainAllQueues();
    const res = await app.inject({ method: "POST", url: `/v1/court/allocations/${r.json().allocationId}/recuse`, headers: judge(), payload: {
      reason: "Conflict", method: "workload_balancing", candidates: [cand(OFF_A)], expectedVersion: 1 } });
    expect(res.statusCode).toBe(422);
    expect((await activeAlloc(T, caseId)).officer_id).toBe(OFF_A);
  });
});

describe("immutable, hash-chained, verifiable audit trail (§41)", () => {
  it("UPDATE and DELETE on the decision log are refused at the DB layer", async () => {
    const caseId = await newCase(T, "RJJP01-AUD-00000001");
    await allocate(caseId, { method: "workload_balancing", candidates: [cand(OFF_A)] });
    await drainAllQueues();
    const [d] = await decisions(T, caseId);
    await expect(asTenant(T, (sql) => sql`UPDATE court.court_allocation_decision SET rationale = 'edited' WHERE id = ${d.id}`)).rejects.toThrow(/append-only/);
    await expect(asTenant(T, (sql) => sql`DELETE FROM court.court_allocation_decision WHERE id = ${d.id}`)).rejects.toThrow(/append-only/);
  });
  it("every decision on a multi-step case verifies (hash chain + reproducibility)", async () => {
    const caseId = await newCase(T, "RJJP01-AUD-00000002");
    const r = await allocate(caseId, { method: "random", candidates: [cand(OFF_A), cand(OFF_B), cand(OFF_C)] });
    await drainAllQueues();
    const cur = await activeAlloc(T, caseId);
    await app.inject({ method: "POST", url: `/v1/court/allocations/${r.json().allocationId}/recuse`, headers: judge(), payload: {
      reason: "Prior professional association", method: "round_robin", expectedVersion: 1, candidates: [cand(OFF_A), cand(OFF_B), cand(OFF_C)] } });
    await drainAllQueues();
    expect(cur).toBeTruthy();
    const ds = await decisions(T, caseId);
    expect(ds.length).toBe(2);
    expect(ds[0].prev_hash).toBe("0".repeat(64));
    expect(ds[1].prev_hash).toBe(ds[0].decision_hash);
    for (const d of ds) {
      const v = await app.inject({ method: "GET", url: `/v1/court/allocation-decisions/${d.id}/verify`, headers: registrar() });
      expect(v.json()).toMatchObject({ hashOk: true, reproducible: true, chainOk: true, seqOk: true });
    }
    const trail = await app.inject({ method: "GET", url: `/v1/court/cases/${caseId}/allocation-trail`, headers: registrar() });
    expect(trail.json().chain).toEqual({ length: 2, intact: true, brokenAt: [] });
  });
});

describe("tenant-configured rule (§47) + validation + authorisation", () => {
  it("a method the tenant has not enabled is refused (422 ALLOCATION_METHOD_DISABLED)", async () => {
    const c = await newCase(T2, "RJJP02-CFG-00000001");
    const res = await allocate(c, { method: "random", candidates: [cand(OFF_A)] }, hdr(REGISTRAR, ["registrar"], T2));
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("ALLOCATION_METHOD_DISABLED");
  });
  it("the tenant default workload ceiling (20) is applied to candidates without their own limit", async () => {
    const c = await newCase(T2, "RJJP02-CFG-00000002");
    const res = await allocate(c, { method: "round_robin", candidates: [cand(OFF_A, { currentWorkload: 20 }), cand(OFF_B, { currentWorkload: 19 })] }, hdr(REGISTRAR, ["registrar"], T2));
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect((await activeAlloc(T2, c)).officer_id).toBe(OFF_B);
  });
  it("validates input (400), unknown case (404) and roles (403)", async () => {
    const caseId = await newCase(T, "RJJP01-VAL-00000001");
    expect((await allocate(caseId, { method: "manual_with_approval", candidates: [cand(OFF_A)] })).statusCode).toBe(400);
    expect((await allocate(caseId, { method: "pecuniary_value", candidates: [cand(OFF_A, { minValuePaise: "5", maxValuePaise: "1" })] })).statusCode).toBe(400);
    expect((await allocate(caseId, { method: "random", candidates: [cand(OFF_A), cand(OFF_A)] })).statusCode).toBe(400);
    expect((await allocate(randomUUID(), { method: "random", candidates: [cand(OFF_A)] })).statusCode).toBe(404);
    expect((await allocate(caseId, { method: "random", candidates: [cand(OFF_A)] }, hdr(REGISTRAR, ["court_clerk"]))).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/v1/court/allocations", headers: hdr(REGISTRAR, ["citizen"]) })).statusCode).toBe(403);
  });
  it("lists allocations with filters", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/court/allocations?officerId=${OFF_C}&status=allocated`, headers: registrar() });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.every((a: { officerId: string }) => a.officerId === OFF_C)).toBe(true);
  });
});
