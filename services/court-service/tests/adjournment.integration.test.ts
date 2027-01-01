/**
 * Adjournment Management (§20) — REAL Postgres (RLS under the non-superuser court_svc role),
 * the app's SHARED queue bridged to the real module consumers (subscribeConsumers + queue.start),
 * real routes. Mirrors limitation-sla.integration.test.ts.
 *
 * Proves: FORCE-RLS; request → approve/reject lifecycle via 202 + consumer; maker ≠ checker (403);
 * optimistic lock (409); cost as BigInt paise; SLA/limitation impact RECORDED and emitted while the
 * limitation clock / SLA tracker are NOT mutated; alert flags + producer-only events; config-driven
 * requester vocabulary and per-case limit; tenant isolation.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { subscribeConsumers } from "../src/worker.js";
import { COMMANDS } from "../src/topics.js";
import { istDateOf, addDaysIso } from "../src/modules/limitation-sla/domain.js";
import { drainAllQueues } from "../../../vitest.drain";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();
const OTHER = randomUUID();
const MAKER = randomUUID();   // court clerk — records the request
const CHECKER = randomUUID(); // judge — decides it
const COURT = randomUUID();
const CASE_A = randomUUID();  // the busy matter (ageing, SLA, limitation, reserved order)
const CASE_TERM = randomUUID();
const PARTY = randomUUID();
const H = Array.from({ length: 6 }, () => randomUUID());
const H_MC = [randomUUID(), randomUUID(), randomUUID()];
const H_HELD = randomUUID();
const H_TERM = randomUUID();

const TODAY = istDateOf(new Date());
const SLA_TARGET = addDaysIso(TODAY, 30);
const LIMIT_DUE = addDaysIso(TODAY, 20);
const NEXT_PAST_BOTH = addDaysIso(TODAY, 45);
const NEXT_INSIDE = addDaysIso(TODAY, 10);

const hdr = (actor: string, roles: string[], tid = T) => ({
  authorization: `Bearer ${signToken({ sub: actor, tid, roles, sid: "s-adj" }, SECRET, 3600)}`,
  "x-tenant-id": tid, "content-type": "application/json",
});
const maker = () => hdr(MAKER, ["court_clerk"]);
const checker = () => hdr(CHECKER, ["judge"]);

let app: FastifyInstance;

async function asTenant<R>(tid: string, fn: (sql: typeof sqlClient) => Promise<R>): Promise<R> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${tid}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<R>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rows = async (tid: string, query: (sql: any) => Promise<any[]>): Promise<any[]> => asTenant(tid, (sql) => query(sql));

async function cleanup() {
  await asTenant(T, async (sql) => {
    for (const t of ["adjournment", "reserved_order", "sla_tracker", "limitation_clock", "hearings"]) {
      await sql.unsafe(`DELETE FROM court.${t} WHERE tenant_id = '${T}'`);
    }
    await sql`DELETE FROM court.config_entries WHERE tenant_id = ${T}`;
    await sql`DELETE FROM court.cases WHERE tenant_id = ${T}`;
    await sql`DELETE FROM court.courts WHERE tenant_id = ${T}`;
    await sql`DELETE FROM _outbox.messages WHERE tenant_id = ${T}`;
  });
}

const events = async (topic: string) =>
  rows(T, (sql) => sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${T} AND topic = ${topic} ORDER BY created_at`);

const request = (hearingId: string, body: Record<string, unknown>, headers = maker()) =>
  app.inject({ method: "POST", url: `/v1/court/hearings/${hearingId}/adjournments`, headers, payload: body });
const decide = (id: string, body: Record<string, unknown>, headers = checker()) =>
  app.inject({ method: "PATCH", url: `/v1/court/adjournments/${id}/decide`, headers, payload: body });
const byId = async (id: string) => (await rows(T, (sql) => sql`SELECT *, cost_imposed_minor::text AS cost_text, next_hearing_date::text AS next_text FROM court.adjournment WHERE id = ${id}`))[0];

async function seedRequest(hearingId: string, body: Record<string, unknown>): Promise<string> {
  const res = await request(hearingId, body);
  expect(res.statusCode).toBe(202);
  await drainAllQueues();
  return res.json().adjournmentId as string;
}

beforeAll(async () => {
  app = await buildApp();
  // Bridge the app's SHARED queue to the REAL module consumers — the queue the routes publish to.
  subscribeConsumers();
  await queue.start();

  await cleanup();
  await asTenant(T, async (sql) => {
    await sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${COURT}, ${T}, 'Tehsil Revenue Court, Sonipat', 'revenue_court')`;
    await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date)
      VALUES (${CASE_A}, ${T}, 'HRSN010012342024', 'civil', 'pending', 'pending', 'Ramesh Kumar v. Gram Panchayat Kharkhoda', ${addDaysIso(TODAY, -800)}),
             (${CASE_TERM}, ${T}, 'HRSN010098762026', 'civil', 'disposed', 'disposed', 'Suman Devi v. State of Haryana', ${addDaysIso(TODAY, -100)})`;
    const hs = (id: string, caseId: string, status: string) => sql`
      INSERT INTO court.hearings (id, tenant_id, case_id, scheduled_date, status, purpose)
      VALUES (${id}, ${T}, ${caseId}, ${addDaysIso(TODAY, 5) + "T05:30:00Z"}, ${status}, 'arguments')`;
    for (const id of [...H, ...H_MC]) await hs(id, CASE_A, "scheduled");
    await hs(H_HELD, CASE_A, "held");
    await hs(H_TERM, CASE_TERM, "scheduled");
    await sql`INSERT INTO court.sla_tracker (id, tenant_id, case_id, started_on, sla_days, target_date, status)
      VALUES (${randomUUID()}, ${T}, ${CASE_A}, ${addDaysIso(TODAY, -60)}, 90, ${SLA_TARGET}, 'running')`;
    await sql`INSERT INTO court.limitation_clock (id, tenant_id, case_id, trigger_kind, trigger_date, period_days, original_due_date, due_date, status)
      VALUES (${randomUUID()}, ${T}, ${CASE_A}, 'appeal_order_date', ${addDaysIso(TODAY, -10)}, 30, ${LIMIT_DUE}, ${LIMIT_DUE}, 'running')`;
    await sql`INSERT INTO court.reserved_order (id, tenant_id, case_id, reserved_on, max_days, original_expected_date, expected_pronouncement_date, status)
      VALUES (${randomUUID()}, ${T}, ${CASE_A}, ${addDaysIso(TODAY, -60)}, 90, ${addDaysIso(TODAY, 30)}, ${addDaysIso(TODAY, 30)}, 'reserved')`;
    // §47: per-case limit of 2 approved adjournments; tenant adds a bespoke requester kind.
    await sql`INSERT INTO court.config_entries (id, tenant_id, namespace, config_key, value, active)
      VALUES (${randomUUID()}, ${T}, 'adjournment_policy', 'default', '{"maxPerCase":2}'::jsonb, true),
             (${randomUUID()}, ${T}, 'adjournment_requester', 'litigant', '{}'::jsonb, true),
             (${randomUUID()}, ${T}, 'adjournment_requester', 'advocate', '{}'::jsonb, true),
             (${randomUUID()}, ${T}, 'adjournment_requester', 'legal_aid_counsel', '{}'::jsonb, true)`;
  });
});

afterAll(async () => {
  await queue.stop();
  await cleanup();
  await app.close();
  await sqlClient.end();
});

describe("RLS on the adjournment table", () => {
  it("ENABLE + FORCE row level security", async () => {
    const r = await sqlClient`SELECT relrowsecurity, relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'court' AND relname = 'adjournment'`;
    expect(r).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });
});

describe("request (§20)", () => {
  let id = "";
  it("records a request: 202, row + snapshot fields, attribution from requester, computed alert flags, requested event", async () => {
    id = await seedRequest(H[0]!, {
      requestedByKind: "advocate", requestingPartyId: PARTY, reason: "Counsel on leave — medical emergency in family",
      supportingDocRef: "DOC/2027/LV-118",
    });
    const r = await byId(id);
    expect(r).toMatchObject({
      status: "requested", case_id: CASE_A, hearing_id: H[0], requested_by_kind: "advocate", requested_by_actor: MAKER,
      delay_attribution: "advocate", previous_adjournment_count: 0, cost_text: "0", request_date: TODAY,
      supporting_doc_ref: "DOC/2027/LV-118", version: 1,
    });
    // ageing (800d > 730d) + reserved order open 60d (> 45d threshold); not repeat (first) and not over the limit.
    expect([...r.alert_flags].sort()).toEqual(["AGEING_CRITICAL", "ORDER_RESERVED_BEYOND_THRESHOLD"]);
    const ev = await events("court.adjournment.requested");
    expect(ev).toHaveLength(1);
    expect(ev[0].payload).toMatchObject({ adjournmentId: id, caseId: CASE_A, hearingId: H[0], requestedByKind: "advocate" });
    expect(await events("court.adjournment.limit_exceeded")).toHaveLength(0);
  });

  it("rejects a requester kind outside the tenant's configured vocabulary (422)", async () => {
    const res = await request(H[1]!, { requestedByKind: "court", reason: "Court notice not served on respondent" });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("ADJOURNMENT_INVALID");
  });

  it("accepts a bespoke configured kind, attributed to the party", async () => {
    const aid = await seedRequest(H[1]!, { requestedByKind: "legal_aid_counsel", reason: "Awaiting government reply on land records" });
    expect((await byId(aid)).delay_attribution).toBe("party");
  });

  it("a second undecided request on the same hearing is a 409", async () => {
    const res = await request(H[0]!, { requestedByKind: "litigant", reason: "Seeking more time to file rejoinder" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("ADJOURNMENT_DUPLICATE_OPEN");
  });

  it("404 unknown hearing; 422 held hearing; 422 hearing of a disposed case", async () => {
    expect((await request(randomUUID(), { requestedByKind: "litigant", reason: "Illness of the party" })).statusCode).toBe(404);
    const held = await request(H_HELD, { requestedByKind: "litigant", reason: "Illness of the party" });
    expect(held.statusCode).toBe(422);
    expect(held.json().error.code).toBe("HEARING_INVALID_TRANSITION");
    const term = await request(H_TERM, { requestedByKind: "litigant", reason: "Illness of the party" });
    expect(term.statusCode).toBe(422);
    expect(term.json().error.code).toBe("CASE_TERMINAL");
  });

  it("400 on a too-short reason; 403 for a role that may not record requests", async () => {
    expect((await request(H[2]!, { requestedByKind: "litigant", reason: "x" })).statusCode).toBe(400);
    expect((await request(H[2]!, { requestedByKind: "litigant", reason: "Illness of the party" }, hdr(MAKER, ["citizen"]))).statusCode).toBe(403);
  });

  it("amend: optimistic lock (409 on a stale version), applies on the right one", async () => {
    const stale = await app.inject({ method: "PATCH", url: `/v1/court/adjournments/${id}`, headers: maker(), payload: { reason: "Counsel on leave until 15th", expectedVersion: 9 } });
    expect(stale.statusCode).toBe(409);
    const ok = await app.inject({ method: "PATCH", url: `/v1/court/adjournments/${id}`, headers: maker(), payload: { reason: "Counsel on leave until the 15th — leave letter attached", expectedVersion: 1 } });
    expect(ok.statusCode).toBe(202);
    await drainAllQueues();
    expect(await byId(id)).toMatchObject({ reason: "Counsel on leave until the 15th — leave letter attached", version: 2 });
  });
});

describe("decision — maker-checker, cost, impact (§20) — clocks are NOT mutated", () => {
  let id = "";
  it("a clerk role may not decide at all (403 FORBIDDEN)", async () => {
    id = (await rows(T, (sql) => sql`SELECT id FROM court.adjournment WHERE hearing_id = ${H[0]}`))[0].id;
    const r = await byId(id);
    const res = await decide(id, { decision: "approved", nextHearingDate: NEXT_INSIDE, expectedVersion: r.version }, maker());
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("FORBIDDEN");
  });

  it("maker-checker: a deciding-role officer cannot decide the request THEY recorded (403 MAKER_CHECKER_VIOLATION)", async () => {
    const reg = hdr(randomUUID(), ["registrar"]);
    const res0 = await request(H[5]!, { requestedByKind: "litigant", reason: "Witness summons not yet served" }, reg);
    expect(res0.statusCode).toBe(202);
    await drainAllQueues();
    const own = res0.json().adjournmentId as string;
    const v = (await byId(own)).version;
    const res = await decide(own, { decision: "approved", nextHearingDate: NEXT_INSIDE, expectedVersion: v }, reg);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("MAKER_CHECKER_VIOLATION");
    // A different officer may decide it (tidy up: reject).
    expect((await decide(own, { decision: "rejected", officerRemarks: "Summons already served on 2nd", expectedVersion: v })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await byId(own)).status).toBe("rejected");
  });

  it("approval requires a next date; rejection requires remarks and cannot carry cost (400)", async () => {
    const v = (await byId(id)).version;
    expect((await decide(id, { decision: "approved", expectedVersion: v })).statusCode).toBe(400);
    expect((await decide(id, { decision: "rejected", expectedVersion: v })).statusCode).toBe(400);
    expect((await decide(id, { decision: "rejected", officerRemarks: "No ground", costImposedMinor: "100", expectedVersion: v })).statusCode).toBe(400);
  });

  it("a next date before the request date is refused (422)", async () => {
    const v = (await byId(id)).version;
    const res = await decide(id, { decision: "approved", nextHearingDate: addDaysIso(TODAY, -3), expectedVersion: v });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("ADJOURNMENT_INVALID");
  });

  it("stale expectedVersion → 409", async () => {
    const res = await decide(id, { decision: "approved", nextHearingDate: NEXT_INSIDE, expectedVersion: 99 });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("ADJOURNMENT_VERSION_CONFLICT");
  });

  it("approve with ₹500 cost (50000 paise) past the SLA target and limitation due date → impact recorded + events; clocks untouched", async () => {
    const clockBefore = await rows(T, (sql) => sql`SELECT due_date::text AS due, status, version FROM court.limitation_clock WHERE case_id = ${CASE_A}`);
    const slaBefore = await rows(T, (sql) => sql`SELECT target_date::text AS target, status, version FROM court.sla_tracker WHERE case_id = ${CASE_A}`);
    const v = (await byId(id)).version;
    const res = await decide(id, { decision: "approved", nextHearingDate: NEXT_PAST_BOTH, costImposedMinor: "50000", officerRemarks: "Last opportunity; costs of Rs 500 to be paid before next date", expectedVersion: v });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const r = await byId(id);
    expect(r).toMatchObject({
      status: "approved", decided_by: CHECKER, cost_text: "50000", next_text: NEXT_PAST_BOTH,
      sla_breach_projected: true, limitation_at_risk: true, officer_remarks: "Last opportunity; costs of Rs 500 to be paid before next date",
    });
    expect(r.delay_days).toBe(40);
    expect(r.sla_target_date).toBeTruthy();
    expect(r.alert_flags).toContain("DISPOSAL_AT_RISK");

    const approved = await events("court.adjournment.approved");
    expect(approved).toHaveLength(1);
    expect(approved[0].payload).toMatchObject({
      adjournmentId: id, nextHearingDate: NEXT_PAST_BOTH, costImposedMinor: "50000", delayAttribution: "advocate",
      impact: { slaBreachProjected: true, limitationAtRisk: true, limitationDueDate: LIMIT_DUE, slaTargetDate: SLA_TARGET },
    });
    expect((await events("court.adjournment.cost_imposed"))[0].payload).toMatchObject({ adjournmentId: id, costImposedMinor: "50000" });
    expect((await events("court.adjournment.disposal_at_risk"))[0].payload).toMatchObject({ adjournmentId: id, slaBreachProjected: true, limitationAtRisk: true });

    // DECOUPLED: the merged limitation clock and SLA tracker are not mutated by the adjournment.
    expect(await rows(T, (sql) => sql`SELECT due_date::text AS due, status, version FROM court.limitation_clock WHERE case_id = ${CASE_A}`)).toEqual(clockBefore);
    expect(await rows(T, (sql) => sql`SELECT target_date::text AS target, status, version FROM court.sla_tracker WHERE case_id = ${CASE_A}`)).toEqual(slaBefore);
    // ...and the hearing row itself is untouched (no auto-reschedule / status flip).
    expect((await rows(T, (sql) => sql`SELECT status FROM court.hearings WHERE id = ${H[0]}`))[0].status).toBe("scheduled");
  });

  it("an approved adjournment cannot be re-decided the other way (422); same-way redelivery is a no-op", async () => {
    const r = await byId(id);
    const flip = await decide(id, { decision: "rejected", officerRemarks: "Changed my mind", expectedVersion: r.version });
    expect(flip.statusCode).toBe(422);
    expect(flip.json().error.code).toBe("ADJOURNMENT_INVALID_TRANSITION");
    const again = await decide(id, { decision: "approved", nextHearingDate: NEXT_PAST_BOTH, expectedVersion: r.version - 1 });
    expect(again.statusCode).toBe(202);
    await drainAllQueues();
    expect((await byId(id)).version).toBe(r.version);
  });

  it("reject: status + remarks recorded, rejected event, zero cost", async () => {
    const rid = (await rows(T, (sql) => sql`SELECT id FROM court.adjournment WHERE hearing_id = ${H[1]}`))[0].id;
    const v = (await byId(rid)).version;
    const res = await decide(rid, { decision: "rejected", officerRemarks: "Government reply already on record; no ground for delay", expectedVersion: v });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    expect(await byId(rid)).toMatchObject({ status: "rejected", decided_by: CHECKER, cost_text: "0", officer_remarks: "Government reply already on record; no ground for delay" });
    expect((await events("court.adjournment.rejected")).map((e) => e.payload)).toContainEqual(expect.objectContaining({ adjournmentId: rid, caseId: CASE_A }));
  });

  it("a rejected hearing may be requested again (fresh id)", async () => {
    const nid = await seedRequest(H[1]!, { requestedByKind: "litigant", reason: "Documents from the Patwari awaited" });
    expect(nid).not.toBe((await rows(T, (sql) => sql`SELECT id FROM court.adjournment WHERE hearing_id = ${H[1]} AND status = 'rejected'`))[0].id);
  });
});

describe("alerts (§20) — computed flags and producer-only events", () => {
  it("approving within both horizons imposes no disposal-at-risk and no cost event", async () => {
    const id = await seedRequest(H[2]!, { requestedByKind: "litigant", reason: "Party unwell, medical certificate enclosed" });
    const v = (await byId(id)).version;
    expect((await decide(id, { decision: "approved", nextHearingDate: NEXT_INSIDE, expectedVersion: v })).statusCode).toBe(202);
    await drainAllQueues();
    const r = await byId(id);
    expect(r).toMatchObject({ status: "approved", sla_breach_projected: false, limitation_at_risk: false, cost_text: "0" });
    expect(r.alert_flags).not.toContain("DISPOSAL_AT_RISK");
    expect(await events("court.adjournment.disposal_at_risk")).toHaveLength(1); // only the earlier one
    expect(await events("court.adjournment.cost_imposed")).toHaveLength(1);
  });

  it("per-case limit (config maxPerCase=2): the request after 2 approved adjournments trips the limit alert", async () => {
    // Two approved exist on CASE_A (H[0], H[2]) → a new request is the third.
    const id = await seedRequest(H[3]!, { requestedByKind: "litigant", reason: "Awaiting certified copy of the mutation order" });
    const r = await byId(id);
    expect(r.previous_adjournment_count).toBe(2);
    expect(r.alert_flags).toContain("ADJOURNMENT_LIMIT_EXCEEDED");
    const ev = await events("court.adjournment.limit_exceeded");
    expect(ev).toHaveLength(1);
    expect(ev[0].payload).toMatchObject({ adjournmentId: id, caseId: CASE_A, previousApprovedCount: 2, maxPerCase: 2 });
  });

  it("one party repeatedly seeking adjournments is flagged", async () => {
    // Named party already has H[0] (approved) — H[4] is its second non-rejected request → at threshold 2.
    const id = await seedRequest(H[4]!, { requestedByKind: "advocate", requestingPartyId: PARTY, reason: "New counsel engaged; needs time to study the record" });
    expect((await byId(id)).alert_flags).toContain("REPEAT_PARTY_ADJOURNMENTS");
  });
});

describe("reads, config & tenant isolation", () => {
  it("case history: cost as a paise string, approved count, policy + current alert flags", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/court/cases/${CASE_A}/adjournments`, headers: checker() });
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b.approvedCount).toBe(2);
    expect(b.policy.maxPerCase).toBe(2);
    expect(b.items.find((x: { costImposedMinor: string }) => x.costImposedMinor === "50000")).toBeTruthy();
    expect(b.alertFlags).toEqual(expect.arrayContaining(["AGEING_CRITICAL", "ORDER_RESERVED_BEYOND_THRESHOLD", "REPEAT_PARTY_ADJOURNMENTS", "DISPOSAL_AT_RISK"]));
  });

  it("list filters by status; get-by-id serialises money", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/court/adjournments?status=approved", headers: checker() });
    expect(res.statusCode).toBe(200);
    expect(res.json().count).toBe(2);
    const one = res.json().items[0];
    const got = await app.inject({ method: "GET", url: `/v1/court/adjournments/${one.id}`, headers: checker() });
    expect(typeof got.json().costImposedMinor).toBe("string");
  });

  it("another tenant sees nothing and cannot decide (404); an unset GUC sees nothing", async () => {
    const id = (await rows(T, (sql) => sql`SELECT id FROM court.adjournment LIMIT 1`))[0].id;
    const foreign = hdr(CHECKER, ["judge"], OTHER);
    expect((await app.inject({ method: "GET", url: `/v1/court/adjournments/${id}`, headers: foreign })).statusCode).toBe(404);
    expect((await app.inject({ method: "PATCH", url: `/v1/court/adjournments/${id}/decide`, headers: foreign, payload: { decision: "rejected", officerRemarks: "n/a", expectedVersion: 1 } })).statusCode).toBe(404);
    expect((await rows(OTHER, (sql) => sql`SELECT id FROM court.adjournment`)).length).toBe(0);
    expect((await sqlClient`SELECT id FROM court.adjournment WHERE tenant_id = ${T}`).length).toBe(0);
  });
});

describe("separation of duties — amender and consumer-level maker-checker", () => {
  it("clerk requests → registrar amends → the SAME registrar cannot decide (403); row unchanged", async () => {
    const reg = hdr(randomUUID(), ["registrar"]);
    const id = await seedRequest(H_MC[0]!, { requestedByKind: "litigant", reason: "Awaiting certified copy of the demarcation report" });
    const v1 = (await byId(id)).version;
    const am = await app.inject({ method: "PATCH", url: `/v1/court/adjournments/${id}`, headers: reg, payload: { reason: "Awaiting certified copy of the demarcation report from Tehsildar", expectedVersion: v1 } });
    expect(am.statusCode).toBe(202);
    await drainAllQueues();
    const after = await byId(id);
    expect(after.version).toBe(v1 + 1);
    const res = await decide(id, { decision: "approved", nextHearingDate: NEXT_INSIDE, expectedVersion: after.version }, reg);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("MAKER_CHECKER_VIOLATION");
    expect((await byId(id)).status).toBe("requested");
    // A third officer (the judge) may still decide it.
    expect((await decide(id, { decision: "rejected", officerRemarks: "Copy is already on record", expectedVersion: after.version })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await byId(id)).status).toBe("rejected");
  });

  it("consumer backstop: a decide command published DIRECTLY with actorId == requester is refused — no write, no approved event, no approve audit", async () => {
    const id = await seedRequest(H_MC[1]!, { requestedByKind: "litigant", reason: "Party seeks time to engage a new advocate" });
    const before = await byId(id);
    await queue.publish(COMMANDS.decideAdjournment, {
      messageId: randomUUID(), type: COMMANDS.decideAdjournment, tenantId: T, actorId: MAKER, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { adjournmentId: id, tenantId: T, decision: "approved", nextHearingDate: NEXT_INSIDE, expectedVersion: before.version, asOf: TODAY },
    });
    await drainAllQueues();
    const after = await byId(id);
    expect(after.status).toBe("requested");
    expect(after.version).toBe(before.version);
    expect(after.decided_by).toBeNull();
    expect((await events("court.adjournment.approved")).map((e) => e.payload.adjournmentId)).not.toContain(id);
    const audits = await events("audit.event.record");
    expect(audits.filter((a) => a.payload.resourceId === id && a.payload.action === "approve_adjournment")).toHaveLength(0);
  });

  it("consumer backstop: a non-numeric cost is a permanent refusal, not a retry loop (row untouched)", async () => {
    const id = await seedRequest(H_MC[2]!, { requestedByKind: "litigant", reason: "Respondent has not filed written statement" });
    const before = await byId(id);
    await queue.publish(COMMANDS.decideAdjournment, {
      messageId: randomUUID(), type: COMMANDS.decideAdjournment, tenantId: T, actorId: CHECKER, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { adjournmentId: id, tenantId: T, decision: "approved", nextHearingDate: NEXT_INSIDE, costImposedMinor: "5oo", expectedVersion: before.version, asOf: TODAY },
    });
    await drainAllQueues();
    expect(await byId(id)).toMatchObject({ status: "requested", version: before.version });
  });

  it("no event payload carries free-text officer remarks", async () => {
    for (const t of ["court.adjournment.rejected", "court.adjournment.approved"]) {
      for (const e of await events(t)) expect(JSON.stringify(e.payload)).not.toMatch(/officerRemarks|Last opportunity|No ground/);
    }
  });
});
