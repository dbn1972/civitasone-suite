/**
 * Court Fee Management (§31) — REAL Postgres (RLS under the non-superuser court_svc role), real
 * consumers on the APP's shared queue (subscribeConsumers + queue.start — the same queue the routes
 * publish to), real routes. Mirrors working-calendar.integration.test.ts.
 *
 * Proves: FORCE-RLS on the 5 tables; every money column is BIGINT (no numeric/float anywhere);
 * schedule CRUD (202 → consumer → row + event + audit, 409 optimistic lock, overlap 409, 400 floats);
 * compute/assess (server-authoritative, BigInt strings on the wire); payment + e-receipt + no overpay +
 * idempotency; reconciliation; exemption/waiver/refund maker-checker (403 self-approval); exact
 * BigInt-paise split-payment arithmetic end-to-end.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { subscribeConsumers } from "../src/worker.js";
import { fiscalYearOf, istDateOf } from "../src/modules/court-fee/domain.js";
import { drainAllQueues } from "../../../vitest.drain";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();
const OTHER = randomUUID();
const ADMIN = randomUUID();
const CLERK = randomUUID();      // maker
const REGISTRAR = randomUUID();  // checker
const COURT = randomUUID();
const CASE_CIVIL = randomUUID();
const CASE_REV = randomUUID();
const FY = fiscalYearOf(istDateOf(new Date()));

const hdr = (roles: string[], actor: string, tid = T) => ({
  authorization: `Bearer ${signToken({ sub: actor, tid, roles, sid: "s-fee" }, SECRET, 3600)}`,
  "x-tenant-id": tid, "content-type": "application/json",
});
const admin = () => hdr(["court_admin"], ADMIN);
const clerk = () => hdr(["court_clerk"], CLERK);
const registrar = () => hdr(["registrar"], REGISTRAR);

let app: FastifyInstance;

async function asTenant<R>(tid: string, fn: (sql: typeof sqlClient) => Promise<R>): Promise<R> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${tid}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<R>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rows = async (tid: string, q: (sql: any) => Promise<any[]>): Promise<any[]> => asTenant(tid, (sql) => q(sql));
const events = async (topic: string) =>
  rows(T, (sql) => sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${T} AND topic = ${topic} ORDER BY created_at`);

const TABLES = ["court_fee_adjustment", "court_fee_payment", "court_fee_assessment", "court_fee_schedule", "court_fee_receipt_counter"];
async function cleanup() {
  for (const tid of [T, OTHER]) {
    await asTenant(tid, async (sql) => {
      for (const t of TABLES) await sql.unsafe(`DELETE FROM court.${t} WHERE tenant_id = '${tid}'`);
      await sql`DELETE FROM court.cases WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM court.courts WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM _outbox.messages WHERE tenant_id = ${tid}`;
    });
  }
}

const post = (url: string, payload: unknown, h = admin()) => app.inject({ method: "POST", url, headers: h, payload: payload as never });
const patch = (url: string, payload: unknown, h = admin()) => app.inject({ method: "PATCH", url, headers: h, payload: payload as never });
const get = (url: string, h = admin()) => app.inject({ method: "GET", url, headers: h });

/** create an assessment for a case and drain; returns its id */
async function assessFiling(caseId: string, extra: Record<string, unknown> = {}): Promise<string> {
  const res = await post("/v1/court/fees/assessments", { feeType: "filing", caseId, ...extra }, clerk());
  expect(res.statusCode).toBe(202);
  await drainAllQueues();
  return res.json().assessmentId;
}

beforeAll(async () => {
  app = await buildApp();
  subscribeConsumers();
  await queue.start();
  await asTenant(T, async (sql) => {
    await sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${COURT}, ${T}, 'District Court, Lucknow', 'district_court')`;
    await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date, court_id)
      VALUES (${CASE_CIVIL}, ${T}, 'UPLK010000012027', 'civil', 'pending', 'pending', 'Mohan Lal v. Ram Prakash', '2026-12-01', ${COURT})`;
    await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date, court_id)
      VALUES (${CASE_REV}, ${T}, 'UPLK010000022027', 'revenue_appeal', 'pending', 'pending', 'Sita Devi v. Collector, Lucknow', '2026-12-05', ${COURT})`;
  });
});

afterAll(async () => {
  await queue.stop();
  await cleanup();
  await app.close();
  await sqlClient.end();
});

describe("storage: RLS + BIGINT paise", () => {
  it("ENABLE + FORCE row level security on all five tables", async () => {
    const r = await sqlClient`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'court' AND relname = ANY(${TABLES})`;
    expect(r.length).toBe(5);
    for (const row of r) { expect(row.relrowsecurity).toBe(true); expect(row.relforcerowsecurity).toBe(true); }
  });
  it("every *_minor column is BIGINT and there is no float/numeric column in any fee table", async () => {
    const cols = await sqlClient`SELECT table_name, column_name, data_type FROM information_schema.columns
      WHERE table_schema = 'court' AND table_name = ANY(${TABLES})`;
    const minor = cols.filter((c) => c.column_name.endsWith("_minor"));
    expect(minor.length).toBe(16);
    for (const c of minor) expect(c.data_type, `${c.table_name}.${c.column_name}`).toBe("bigint");
    for (const c of cols) expect(["numeric", "real", "double precision", "money"], `${c.table_name}.${c.column_name}`).not.toContain(c.data_type);
  });
  it("an UNSET tenant GUC and another tenant see nothing", async () => {
    const id = randomUUID();
    await asTenant(T, (sql) => sql`INSERT INTO court.court_fee_schedule (id, tenant_id, fee_type, label, effective_from) VALUES (${id}, ${T}, 'cost', 'Costs', '2020-01-01')`);
    expect((await sqlClient`SELECT id FROM court.court_fee_schedule WHERE id = ${id}`).length).toBe(0);
    expect((await rows(OTHER, (sql) => sql`SELECT id FROM court.court_fee_schedule WHERE id = ${id}`)).length).toBe(0);
    expect((await rows(T, (sql) => sql`SELECT id FROM court.court_fee_schedule WHERE id = ${id}`)).length).toBe(1);
    await asTenant(T, (sql) => sql`DELETE FROM court.court_fee_schedule WHERE id = ${id}`);
  });
  it("DB CHECKs reject a net that does not reconcile and a negative amount", async () => {
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_fee_assessment (id, tenant_id, fee_type, schedule_id, as_of, gross_minor, net_minor)
      VALUES (${randomUUID()}, ${T}, 'filing', ${randomUUID()}, '2027-01-02', 10000, 9000)`)).rejects.toThrow();
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_fee_schedule (id, tenant_id, fee_type, label, base_minor, effective_from)
      VALUES (${randomUUID()}, ${T}, 'filing', 'neg', -1, '2020-01-01')`)).rejects.toThrow();
  });
});

describe("fee schedule (config-driven, effective-dated)", () => {
  let filingId = "";
  it("creates the civil filing fee ₹100 (10000 paise) through the command bus; event + audit emitted", async () => {
    const res = await post("/v1/court/fees/schedules", { feeType: "filing", caseType: "civil", label: "Court fee — plaint (civil)", baseMinor: "10000", effectiveFrom: "2020-01-01" });
    expect(res.statusCode).toBe(202);
    filingId = res.json().scheduleId;
    await drainAllQueues();
    const list = (await get("/v1/court/fees/schedules?feeType=filing")).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: filingId, caseType: "civil", baseMinor: "10000", calcMethod: "flat", version: 1, active: true });
    expect((await events("court.fee.schedule_saved")).length).toBe(1);
    expect((await rows(T, (sql) => sql`SELECT 1 FROM _outbox.messages WHERE tenant_id = ${T} AND topic = 'audit.event.record' AND payload->>'action' = 'create_fee_schedule'`)).length).toBe(1);
  });
  it("seeds copy (₹5/page), revenue-appeal ad valorem (1%, min ₹100, max ₹3,00,000), process and inspection heads", async () => {
    const heads = [
      { feeType: "copy", label: "Certified copy — per page", calcMethod: "per_unit", unitMinor: 500, effectiveFrom: "2020-01-01" },
      { feeType: "appeal", caseType: "revenue_appeal", label: "Appeal court fee — 1% ad valorem", calcMethod: "ad_valorem", rateBps: 100, minMinor: "10000", maxMinor: "30000000", effectiveFrom: "2020-01-01" },
      { feeType: "process", label: "Process / summons service fee", baseMinor: "5000", effectiveFrom: "2020-01-01" },
      { feeType: "inspection", label: "Record inspection fee", baseMinor: "2500", effectiveFrom: "2020-01-01" },
    ];
    for (const h of heads) expect((await post("/v1/court/fees/schedules", h)).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get("/v1/court/fees/schedules")).json().count).toBe(5);
  });
  it("a duplicate create is idempotent; an overlapping window for the same scope is 409", async () => {
    const dup = { feeType: "filing", caseType: "civil", label: "Court fee — plaint (civil)", baseMinor: "10000", effectiveFrom: "2020-01-01" };
    expect((await post("/v1/court/fees/schedules", dup)).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get("/v1/court/fees/schedules?feeType=filing")).json().count).toBe(1);
    expect((await post("/v1/court/fees/schedules", { ...dup, baseMinor: "12000", effectiveFrom: "2025-01-01" })).statusCode).toBe(409);
  });
  it("rejects float / negative / non-numeric money and bad shapes (400/422)", async () => {
    const base = { feeType: "filing", caseType: "criminal", label: "x", effectiveFrom: "2020-01-01" };
    expect((await post("/v1/court/fees/schedules", { ...base, baseMinor: 10.5 })).statusCode).toBe(400);
    expect((await post("/v1/court/fees/schedules", { ...base, baseMinor: "100.50" })).statusCode).toBe(400);
    expect((await post("/v1/court/fees/schedules", { ...base, baseMinor: -5 })).statusCode).toBe(400);
    expect((await post("/v1/court/fees/schedules", { ...base, baseMinor: "1e3" })).statusCode).toBe(400);
    expect((await post("/v1/court/fees/schedules", { ...base, calcMethod: "per_unit" })).statusCode).toBe(422);        // needs unitMinor
    expect((await post("/v1/court/fees/schedules", { ...base, effectiveTo: "2019-01-01" })).statusCode).toBe(422);
  });
  it("only court_admin may maintain the schedule", async () => {
    expect((await post("/v1/court/fees/schedules", { feeType: "cost", label: "Costs", baseMinor: "100", effectiveFrom: "2020-01-01" }, clerk())).statusCode).toBe(403);
  });
  it("amend uses optimistic lock: stale 409, then 202 with the right version", async () => {
    expect((await patch(`/v1/court/fees/schedules/${filingId}`, { baseMinor: "11000", expectedVersion: 7 })).statusCode).toBe(409);
    const ok = await patch(`/v1/court/fees/schedules/${filingId}`, { baseMinor: "11000", label: "Court fee — plaint (civil)", expectedVersion: 1 });
    expect(ok.statusCode).toBe(202);
    await drainAllQueues();
    const row = (await get("/v1/court/fees/schedules?feeType=filing")).json().items[0];
    expect(row).toMatchObject({ baseMinor: "11000", version: 2 });
    expect((await events("court.fee.schedule_saved")).length).toBeGreaterThanOrEqual(6);
    // put it back to ₹100 for the remaining scenarios
    expect((await patch(`/v1/court/fees/schedules/${filingId}`, { baseMinor: "10000", expectedVersion: 2 })).statusCode).toBe(202);
    await drainAllQueues();
  });
});

describe("compute preview + assess (server-authoritative BigInt paise)", () => {
  it("previews a filing fee from the case type; amounts are STRINGS on the wire", async () => {
    const r = await get(`/v1/court/fees/compute?feeType=filing&caseId=${CASE_CIVIL}`);
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.breakdown.totalMinor).toBe("10000");
    expect(j.totalDisplay).toBe("₹100.00");
    expect(typeof j.breakdown.totalMinor).toBe("string");
  });
  it("certified copy ₹5/page × 12 = 6000; ad valorem 1% of ₹2,50,000 = 250000; min clamp", async () => {
    expect((await get("/v1/court/fees/compute?feeType=copy&quantity=12")).json().breakdown.totalMinor).toBe("6000");
    const av = (await get("/v1/court/fees/compute?feeType=appeal&caseType=revenue_appeal&claimValueMinor=25000000")).json();
    expect(av.breakdown.totalMinor).toBe("250000");
    const low = (await get("/v1/court/fees/compute?feeType=appeal&caseType=revenue_appeal&claimValueMinor=100000")).json();
    expect(low.breakdown).toMatchObject({ totalMinor: "10000", adjustedBy: "min" });
  });
  it("no schedule in force → 422; ad valorem without a claim value → 422; float claim → 400", async () => {
    expect((await get("/v1/court/fees/compute?feeType=penalty")).statusCode).toBe(422);
    expect((await get("/v1/court/fees/compute?feeType=appeal&caseType=revenue_appeal")).statusCode).toBe(422);
    expect((await get("/v1/court/fees/compute?feeType=appeal&caseType=revenue_appeal&claimValueMinor=1.5")).statusCode).toBe(400);
    expect((await get("/v1/court/fees/compute?feeType=filing&asOf=2019-01-01&caseType=civil")).statusCode).toBe(422); // before effective window
  });
  it("assesses a filing: consumer recomputes from the schedule; row holds a bigint; event emitted; re-assess is idempotent", async () => {
    const refId = randomUUID();
    const res = await post("/v1/court/fees/assessments", { feeType: "filing", caseId: CASE_CIVIL, refType: "filing", refId }, clerk());
    expect(res.statusCode).toBe(202);
    expect(res.json().grossMinor).toBe("10000");
    const id = res.json().assessmentId;
    await drainAllQueues();
    const again = await post("/v1/court/fees/assessments", { feeType: "filing", caseId: CASE_CIVIL, refType: "filing", refId }, clerk());
    expect(again.json().assessmentId).toBe(id);
    await drainAllQueues();
    const r = await rows(T, (sql) => sql`SELECT gross_minor, net_minor, status, case_type, court_id, breakdown FROM court.court_fee_assessment WHERE id = ${id}`);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ status: "assessed", case_type: "civil", court_id: COURT });
    expect(BigInt(r[0].gross_minor)).toBe(10000n);
    expect(r[0].breakdown.totalMinor).toBe("10000");
    expect((await events("court.fee.assessed")).filter((e) => e.payload.assessmentId === id)).toHaveLength(1);
    const view = (await get(`/v1/court/fees/assessments/${id}`)).json();
    expect(view).toMatchObject({ grossMinor: "10000", netMinor: "10000", paidMinor: "0", outstandingMinor: "10000", status: "assessed", payments: [], adjustments: [] });
  });
  it("a tenant without schedules cannot be assessed; an unknown case is 404", async () => {
    expect((await post("/v1/court/fees/assessments", { feeType: "filing", caseType: "civil" }, hdr(["court_clerk"], CLERK, OTHER))).statusCode).toBe(422);
    expect((await post("/v1/court/fees/assessments", { feeType: "filing", caseId: randomUUID() }, clerk())).statusCode).toBe(404);
  });
});

describe("review hardening", () => {
  it("a computed fee beyond BIGINT is refused with 422 at preview and assess (never wedges the worker)", async () => {
    expect((await post("/v1/court/fees/schedules", { feeType: "penalty", label: "Penalty — 100% of claim", calcMethod: "ad_valorem", baseMinor: "1", rateBps: 10000, effectiveFrom: "2020-01-01" })).statusCode).toBe(202);
    await drainAllQueues();
    const big = "9223372036854775807";
    expect((await get(`/v1/court/fees/compute?feeType=penalty&claimValueMinor=${big}`)).statusCode).toBe(422);
    expect((await post("/v1/court/fees/assessments", { feeType: "penalty", claimValueMinor: big }, clerk())).statusCode).toBe(422);
    expect((await get("/v1/court/fees/compute?feeType=penalty&claimValueMinor=1000")).json().breakdown.totalMinor).toBe("1001");
  });
  it("re-assessing the same filing with different inputs is 409; same inputs return the STORED gross", async () => {
    const refId = randomUUID();
    const a = await post("/v1/court/fees/assessments", { feeType: "appeal", caseType: "revenue_appeal", refType: "appeal", refId, claimValueMinor: "25000000" }, clerk());
    expect(a.statusCode).toBe(202); expect(a.json().grossMinor).toBe("250000");
    await drainAllQueues();
    const same = await post("/v1/court/fees/assessments", { feeType: "appeal", caseType: "revenue_appeal", refType: "appeal", refId, claimValueMinor: "25000000" }, clerk());
    expect(same.statusCode).toBe(202); expect(same.json().grossMinor).toBe("250000");
    const diff = await post("/v1/court/fees/assessments", { feeType: "appeal", caseType: "revenue_appeal", refType: "appeal", refId, claimValueMinor: "50000000" }, clerk());
    expect(diff.statusCode).toBe(409);
    expect((await get(`/v1/court/fees/assessments/${a.json().assessmentId}`)).json().grossMinor).toBe("250000");
  });
  it("two overlapping schedule creates for the same scope leave exactly one active row", async () => {
    const base = { feeType: "cost", label: "Costs — adjournment", baseMinor: "20000" };
    const [r1, r2] = await Promise.all([
      post("/v1/court/fees/schedules", { ...base, effectiveFrom: "2020-01-01" }),
      post("/v1/court/fees/schedules", { ...base, effectiveFrom: "2021-01-01" }),
    ]);
    expect([r1.statusCode, r2.statusCode]).toEqual([202, 202]);
    await drainAllQueues().catch(() => undefined);
    expect((await rows(T, (sql) => sql`SELECT id FROM court.court_fee_schedule WHERE tenant_id = ${T} AND fee_type = 'cost' AND active`)).length).toBe(1);
  });
  it("assessment list honours the courtId filter", async () => {
    const other = randomUUID();
    expect((await get(`/v1/court/fees/assessments?courtId=${other}`)).json().count).toBe(0);
    expect((await get(`/v1/court/fees/assessments?courtId=${COURT}`)).json().count).toBeGreaterThan(0);
  });
});

describe("payment + e-receipt + reconciliation", () => {
  let aid = ""; let pay1 = ""; let pay2 = "";
  it("records a part payment → partially_paid, receipt CF/<FY>/000001, paid + receipt_issued events", async () => {
    aid = await assessFiling(CASE_CIVIL);
    const res = await post(`/v1/court/fees/assessments/${aid}/payments`, { amountMinor: "4000", mode: "challan", paymentRef: "GRN-2027-000123", treasuryRef: "TRS-UP-77001" }, clerk());
    expect(res.statusCode).toBe(202);
    pay1 = res.json().paymentId;
    await drainAllQueues();
    const v = (await get(`/v1/court/fees/assessments/${aid}`)).json();
    expect(v).toMatchObject({ status: "partially_paid", paidMinor: "4000", outstandingMinor: "6000" });
    expect(v.payments[0]).toMatchObject({ amountMinor: "4000", receiptNo: `CF/${FY}/000001`, mode: "challan", treasuryRef: "TRS-UP-77001", reconciliationStatus: "pending" });
    const rc = (await get(`/v1/court/fees/payments/${pay1}/receipt`)).json();
    expect(rc).toMatchObject({ receiptNo: `CF/${FY}/000001`, amountMinor: "4000", amountDisplay: "₹40.00", feeType: "filing" });
    expect((await events("court.fee.paid")).find((e) => e.payload.paymentId === pay1)?.payload).toMatchObject({ amountMinor: "4000", receiptNo: `CF/${FY}/000001`, treasuryRef: "TRS-UP-77001" });
    expect((await events("court.fee.receipt_issued")).some((e) => e.payload.paymentId === pay1)).toBe(true);
  });
  it("an identical paymentRef is idempotent (no second receipt, no double count)", async () => {
    expect((await post(`/v1/court/fees/assessments/${aid}/payments`, { amountMinor: "4000", mode: "challan", paymentRef: "GRN-2027-000123" }, clerk())).statusCode).toBe(202);
    await drainAllQueues();
    const v = (await get(`/v1/court/fees/assessments/${aid}`)).json();
    expect(v.paidMinor).toBe("4000"); expect(v.payments).toHaveLength(1);
  });
  it("overpayment is refused (422); the balance clears the fee → paid, receipt 000002", async () => {
    expect((await post(`/v1/court/fees/assessments/${aid}/payments`, { amountMinor: "6001", mode: "cash", paymentRef: "CASH-2" }, clerk())).statusCode).toBe(422);
    expect((await post(`/v1/court/fees/assessments/${aid}/payments`, { amountMinor: 60.5, mode: "cash", paymentRef: "CASH-2" }, clerk())).statusCode).toBe(400);
    const res = await post(`/v1/court/fees/assessments/${aid}/payments`, { amountMinor: "6000", mode: "upi", paymentRef: "UPI-9912" }, clerk());
    pay2 = res.json().paymentId;
    await drainAllQueues();
    const v = (await get(`/v1/court/fees/assessments/${aid}`)).json();
    expect(v).toMatchObject({ status: "paid", paidMinor: "10000", outstandingMinor: "0" });
    expect(v.payments.map((p: { receiptNo: string }) => p.receiptNo)).toEqual([`CF/${FY}/000001`, `CF/${FY}/000002`]);
    expect((await post(`/v1/court/fees/assessments/${aid}/payments`, { amountMinor: "1", mode: "cash", paymentRef: "CASH-3" }, clerk())).statusCode).toBe(422);
  });
  it("reconciles: matching statement → matched; wrong statement → mismatched; stale version 409; clerk 403", async () => {
    expect((await post(`/v1/court/fees/payments/${pay1}/reconcile`, { statementMinor: "4000", expectedVersion: 1 }, clerk())).statusCode).toBe(403);
    expect((await post(`/v1/court/fees/payments/${pay1}/reconcile`, { statementMinor: "4000", expectedVersion: 9 }, registrar())).statusCode).toBe(409);
    expect((await post(`/v1/court/fees/payments/${pay1}/reconcile`, { statementMinor: "4000", treasuryRef: "TRS-UP-77001", expectedVersion: 1 }, registrar())).statusCode).toBe(202);
    expect((await post(`/v1/court/fees/payments/${pay2}/reconcile`, { statementMinor: "5999", expectedVersion: 1 }, registrar())).statusCode).toBe(202);
    await drainAllQueues();
    const v = (await get(`/v1/court/fees/assessments/${aid}`)).json();
    const byId = Object.fromEntries(v.payments.map((p: { id: string }) => [p.id, p]));
    expect(byId[pay1]).toMatchObject({ reconciliationStatus: "matched", statementMinor: "4000", version: 2 });
    expect(byId[pay2]).toMatchObject({ reconciliationStatus: "mismatched", statementMinor: "5999" });
    const rec = await events("court.fee.reconciled");
    expect(rec.map((e) => e.payload.reconciliationStatus).sort()).toEqual(["matched", "mismatched"]);
  });
  it("exact BigInt paise end-to-end: 1% of ₹3,33,333.33 = 333334p paid in 3 parts (111111+111111+111112), no drift", async () => {
    const id = await assessFiling(CASE_REV, { feeType: "appeal", claimValueMinor: "33333333" });
    const v0 = (await get(`/v1/court/fees/assessments/${id}`)).json();
    expect(v0.grossMinor).toBe("333334");
    for (const [i, amt] of ["111111", "111111", "111112"].entries()) {
      expect((await post(`/v1/court/fees/assessments/${id}/payments`, { amountMinor: amt, mode: "online", paymentRef: `PG-${i}` }, clerk())).statusCode).toBe(202);
      await drainAllQueues();
    }
    const v = (await get(`/v1/court/fees/assessments/${id}`)).json();
    expect(v).toMatchObject({ status: "paid", paidMinor: "333334", outstandingMinor: "0" });
    const sum = v.payments.reduce((a: bigint, p: { amountMinor: string }) => a + BigInt(p.amountMinor), 0n);
    expect(sum).toBe(333334n);
  });
});

describe("exemption / waiver / refund — maker-checker", () => {
  it("full exemption: clerk requests, SAME actor cannot decide (403), checker approves → exempted, net 0, event", async () => {
    const id = await assessFiling(CASE_CIVIL, { refType: "filing", refId: randomUUID() });
    const rq = await post(`/v1/court/fees/assessments/${id}/adjustments`, { kind: "exemption", basis: "statutory_exemption_govt_party", reason: "State of U.P. is the appellant — exempt under the Court Fees Act" }, clerk());
    expect(rq.statusCode).toBe(202);
    const adj = rq.json().adjustmentId;
    await drainAllQueues();
    expect((await post(`/v1/court/fees/adjustments/${adj}/decide`, { decision: "approved", expectedVersion: 1 }, clerk())).statusCode).toBe(403);
    // the maker's own role cannot approve even with a judge-level role if the actor is the requester
    expect((await post(`/v1/court/fees/adjustments/${adj}/decide`, { decision: "approved", expectedVersion: 1 }, hdr(["registrar"], CLERK))).statusCode).toBe(403);
    expect((await post(`/v1/court/fees/adjustments/${adj}/decide`, { decision: "approved", expectedVersion: 5 }, registrar())).statusCode).toBe(409);
    expect((await post(`/v1/court/fees/adjustments/${adj}/decide`, { decision: "approved", remarks: "Verified against the plaint", expectedVersion: 1 }, registrar())).statusCode).toBe(202);
    await drainAllQueues();
    const v = (await get(`/v1/court/fees/assessments/${id}`)).json();
    expect(v).toMatchObject({ status: "exempted", exemptionMinor: "10000", netMinor: "0", outstandingMinor: "0" });
    expect(v.adjustments[0]).toMatchObject({ status: "approved", approvedMinor: "10000", requestedBy: CLERK, decidedBy: REGISTRAR });
    expect((await events("court.fee.exempted")).some((e) => e.payload.assessmentId === id && e.payload.netMinor === "0")).toBe(true);
    // an exempt fee can no longer be paid
    expect((await post(`/v1/court/fees/assessments/${id}/payments`, { amountMinor: "1", mode: "cash", paymentRef: "X" }, clerk())).statusCode).toBe(422);
    // re-deciding the same way is an idempotent 202; flipping a decided request is 422
    expect((await post(`/v1/court/fees/adjustments/${adj}/decide`, { decision: "approved", expectedVersion: 2 }, registrar())).statusCode).toBe(202);
    expect((await post(`/v1/court/fees/adjustments/${adj}/decide`, { decision: "rejected", expectedVersion: 2 }, registrar())).statusCode).toBe(422);
  });

  it("partial waiver of ₹40 → net 6000; cannot waive below what is already collected", async () => {
    const id = await assessFiling(CASE_CIVIL, { refType: "filing", refId: randomUUID() });
    await post(`/v1/court/fees/assessments/${id}/payments`, { amountMinor: "5000", mode: "cash", paymentRef: "CASH-W1" }, clerk());
    await drainAllQueues();
    expect((await post(`/v1/court/fees/assessments/${id}/adjustments`, { kind: "waiver", basis: "indigent_person", reason: "Indigent litigant — legal aid certificate", amountMinor: "5001" }, clerk())).statusCode).toBe(422);
    const rq = await post(`/v1/court/fees/assessments/${id}/adjustments`, { kind: "waiver", basis: "indigent_person", reason: "Indigent litigant — legal aid certificate", amountMinor: "4000" }, clerk());
    expect(rq.statusCode).toBe(202);
    await drainAllQueues();
    expect((await post(`/v1/court/fees/adjustments/${rq.json().adjustmentId}/decide`, { decision: "approved", expectedVersion: 1 }, registrar())).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/fees/assessments/${id}`)).json()).toMatchObject({ waiverMinor: "4000", netMinor: "6000", paidMinor: "5000", outstandingMinor: "1000", status: "partially_paid" });
    expect((await events("court.fee.waived")).some((e) => e.payload.assessmentId === id && e.payload.approvedMinor === "4000")).toBe(true);
  });

  it("a rejected request changes nothing; refund: request → approve restores the money trail", async () => {
    const id = await assessFiling(CASE_CIVIL, { refType: "filing", refId: randomUUID() });
    const rq = await post(`/v1/court/fees/assessments/${id}/adjustments`, { kind: "waiver", basis: "other", reason: "Requested without supporting ground" }, clerk());
    await drainAllQueues();
    expect((await post(`/v1/court/fees/adjustments/${rq.json().adjustmentId}/decide`, { decision: "rejected", remarks: "No legal ground", expectedVersion: 1 }, registrar())).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/fees/assessments/${id}`)).json()).toMatchObject({ waiverMinor: "0", netMinor: "10000", status: "assessed" });

    const pay = await post(`/v1/court/fees/assessments/${id}/payments`, { amountMinor: "10000", mode: "treasury", paymentRef: "TR-5521", treasuryRef: "TRS-UP-88210" }, clerk());
    const paymentId = pay.json().paymentId;
    await drainAllQueues();
    // refund more than was paid → 422; refund without a payment → 400; a payment from elsewhere → 404
    expect((await post(`/v1/court/fees/assessments/${id}/adjustments`, { kind: "refund", basis: "excess_collection", reason: "Duplicate challan deposited", amountMinor: "10001", paymentId }, clerk())).statusCode).toBe(422);
    expect((await post(`/v1/court/fees/assessments/${id}/adjustments`, { kind: "refund", basis: "excess_collection", reason: "Duplicate challan deposited", amountMinor: "100" }, clerk())).statusCode).toBe(400);
    expect((await post(`/v1/court/fees/assessments/${id}/adjustments`, { kind: "refund", basis: "excess_collection", reason: "Duplicate challan deposited", amountMinor: "100", paymentId: randomUUID() }, clerk())).statusCode).toBe(404);
    const rf = await post(`/v1/court/fees/assessments/${id}/adjustments`, { kind: "refund", basis: "excess_collection", reason: "Duplicate challan deposited", amountMinor: "2500", paymentId }, clerk());
    expect(rf.statusCode).toBe(202);
    await drainAllQueues();
    expect((await post(`/v1/court/fees/adjustments/${rf.json().adjustmentId}/decide`, { decision: "approved", expectedVersion: 1 }, registrar())).statusCode).toBe(202);
    await drainAllQueues();
    const v = (await get(`/v1/court/fees/assessments/${id}`)).json();
    expect(v).toMatchObject({ paidMinor: "10000", refundedMinor: "2500", status: "partially_paid", outstandingMinor: "2500" });
    expect(v.payments[0]).toMatchObject({ refundedMinor: "2500", status: "received" });
    const ev = (await events("court.fee.refunded")).find((e) => e.payload.assessmentId === id);
    expect(ev?.payload).toMatchObject({ approvedMinor: "2500", paymentId, treasuryRef: "TRS-UP-88210" });
    // refund the rest → payment 'refunded', assessment 'refunded'
    const rf2 = await post(`/v1/court/fees/assessments/${id}/adjustments`, { kind: "refund", basis: "excess_collection", reason: "Balance of duplicate deposit", amountMinor: "7500", paymentId }, clerk());
    await drainAllQueues();
    expect((await post(`/v1/court/fees/adjustments/${rf2.json().adjustmentId}/decide`, { decision: "approved", expectedVersion: 1 }, registrar())).statusCode).toBe(202);
    await drainAllQueues();
    const v2 = (await get(`/v1/court/fees/assessments/${id}`)).json();
    expect(v2).toMatchObject({ refundedMinor: "10000", status: "refunded" });
    expect(v2.payments[0].status).toBe("refunded");
  });

  it("reads are tenant-scoped (another tenant sees no assessments) and clerks/judges have the right read access", async () => {
    expect((await get("/v1/court/fees/assessments", hdr(["court_admin"], ADMIN, OTHER))).json().count).toBe(0);
    expect((await get("/v1/court/fees/assessments", hdr(["judge"], randomUUID()))).statusCode).toBe(200);
    expect((await get("/v1/court/fees/assessments", hdr(["citizen"], randomUUID()))).statusCode).toBe(403);
    expect((await get(`/v1/court/fees/assessments/${randomUUID()}`)).statusCode).toBe(404);
  });
});
