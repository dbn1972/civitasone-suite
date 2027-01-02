/**
 * Government loans & advances and employee claims, end to end against a REAL Postgres (migrated through 0178,
 * run as the NOBYPASSRLS payroll_svc role) through buildApp(), the app's SHARED queue and the real consumers:
 *
 *  1. An HBA is applied for (eligibility checked), sanctioned under maker-checker (self-sanction refused, the
 *     beneficiary employee refused), disbursed (the filer may not), gets a principal-then-interest recovery
 *     schedule, and a REAL payroll run for the period deducts ADVANCE_RECOVERY on the slip, posts the recovery
 *     and reduces the outstanding; an unwound run restores it; foreclosure closes it.
 *  2. An LTC and a CEA claim compute entitlement by pay level, pass verification + maker-checker sanction
 *     (self-sanction refused) and record payment as an approved reimbursement the run pays.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import type { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import type { FastifyInstance } from "fastify";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const OFFICER_A = randomUUID();   // files applications / submits claims (payroll_officer)
const CHECKER_B = randomUUID();   // sanctions / disburses (payroll_admin)
const SELF_ACTOR = randomUUID();  // the login of the beneficiary employee
const OTHER_ACTOR = randomUUID(); // some other employee's login
const DISBURSER_C = randomUUID(); // third officer: releases the money (neither filer nor sanctioner)

const H = vi.hoisted(() => ({
  feed: new Map<string, Array<Record<string, unknown>>>(),
  actorEmployee: new Map<string, string>(),
}));

vi.mock("../src/shared/hrms-client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/shared/hrms-client.js")>();
  return {
    ...actual,
    fetchPayrollInput: vi.fn(async (tenantId: string, month: string) => ({ month, employees: H.feed.get(tenantId) ?? [], lopDays: {} })),
    resolveActorEmployeeId: vi.fn(async (_tenantId: string, actorId: string) => H.actorEmployee.get(actorId) ?? null),
  };
});

const { db, sqlClient } = await import("../src/shared/db.js");
const { queue } = await import("../src/shared/infra.js");
const { registerPayrollConsumers } = await import("../src/modules/payroll/consumer.js");
const { registerAdvanceConsumers } = await import("../src/modules/advances/consumer.js");
const { registerClaimConsumers } = await import("../src/modules/claims/consumer.js");
const { unwindRunRecoveries, collectDueRecoveries } = await import("../src/modules/advances/recovery.js");
const { recomputeAdvance } = await import("../src/modules/advances/repo.js");
const { COMMANDS } = await import("../src/topics.js");

{
  // The worker runs every consumer inside the message's tenant (RLS GUC); do the same here.
  type Hd = (m: { tenantId: string }) => Promise<void>;
  const q = queue as unknown as { subscribe: (topic: string, h: Hd) => void };
  const raw = q.subscribe.bind(q);
  q.subscribe = (topic: string, h: Hd) => raw(topic, (m) => runWithTenant(m.tenantId, () => h(m)) as Promise<void>);
}
registerPayrollConsumers(queue);
registerAdvanceConsumers(queue);
registerClaimConsumers(queue);
const drain = () => (queue as unknown as MemoryQueue).drain();

type Rows = Array<Record<string, unknown>>;
const read = <T,>(tenant: string, fn: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<T>): Promise<T> =>
  runWithTenant(tenant, () => db.transaction((tx) => fn(tx as never))) as Promise<T>;
const rowsOf = (r: unknown): Rows => Array.from(r as Iterable<Record<string, unknown>>);
const auth = (actor: string, tenant: string, roles: string[]) => ({ authorization: `Bearer ${signToken({ sub: actor, tid: tenant, roles, sid: "s1" }, SECRET)}` });
const OFFICER = ["payroll_officer"];
const ADMIN = ["payroll_admin"];

let app: FastifyInstance;
beforeAll(async () => {
  const { buildApp } = await import("../src/app.js");
  app = await buildApp();
  await queue.start();
});
afterAll(async () => {
  await queue.stop();
  await app?.close();
  await sqlClient.end();
});

const employee = (id: string, no: string, name: string, basicMinor: string, payLevel: number) => ({
  id, employeeNo: no, fullName: name, basicMinor, dateOfJoining: "2016-07-01", payStructureId: null, bankAccountNo: null, bankIfsc: null,
  pan: null, uan: null, cityClass: "X" as const, taxRegime: "new" as const, departmentId: randomUUID(), pensionScheme: "NPS" as const,
  stateCode: "MP", payLevel,
});

async function call(method: "GET" | "POST" | "PUT", url: string, actor: string, tenant: string, roles: string[], payload?: unknown) {
  const res = await app.inject({ method, url, headers: auth(actor, tenant, roles), ...(payload === undefined ? {} : { payload: payload as object }) });
  await drain();
  return { status: res.statusCode, body: res.json() as Record<string, any> };
}

describe("government advances: HBA through payroll recovery", () => {
  const tenant = randomUUID();
  const emp = randomUUID();
  let hbaId = "";
  let pcId = "";
  let runId = "";

  beforeAll(async () => {
    // Level 10 official, basic pay Rs 60,000.
    H.feed.set(tenant, [employee(emp, "MP-TRY-0412", "Meenakshi Iyer", "6000000", 10)]);
    H.actorEmployee.set(SELF_ACTOR, emp);
    H.actorEmployee.set(OTHER_ACTOR, randomUUID());
    await read(tenant, async (tx) => {
      await tx.execute(sql`INSERT INTO payroll.dearness_allowance_rates (tenant_id, effective_from, rate_bps) VALUES (${tenant}::uuid, '2026-01-01'::date, 5000)`);
      await tx.execute(sql`INSERT INTO payroll.payroll_professional_tax (tenant_id, state_code, slab_from_minor, slab_to_minor, pt_amount_minor) VALUES (${tenant}::uuid, 'MP', 0, 999999999999, 20000)`);
    });
  });

  const apply = (over: Record<string, unknown> = {}) => call("POST", "/v1/payroll/advances", OFFICER_A, tenant, OFFICER, {
    employeeId: emp, typeCode: "hba", requestedMinor: 20_000_000, principalInstalments: 12, purpose: "Construction of residence at Hoshangabad Road, Bhopal", ...over,
  });

  it("lists the advance types with their provisional rules, HBA interest-bearing and festival interest-free", async () => {
    const r = await call("GET", "/v1/payroll/advance-types", CHECKER_B, tenant, ADMIN);
    const types = r.body.types as Array<Record<string, any>>;
    const hba = types.find((t) => t.code === "hba")!;
    expect(hba).toMatchObject({ interestBearing: true, interestRateBps: 710, maxPrincipalInstalments: 180, maxInterestInstalments: 60, provisional: true });
    expect(types.find((t) => t.code === "festival")).toMatchObject({ interestBearing: false, interestRateBps: 0, maxPrincipalMinor: 1_000_000 });
  });

  it("eligibility: a request above 34 x basic pay is refused up front with the reason", async () => {
    const r = await apply({ requestedMinor: 250_000_000 }); // Rs 25 lakh; 34 x Rs 60,000 = Rs 20.4 lakh
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("ADVANCE_NOT_ELIGIBLE");
    expect(r.body.message).toContain("EXCEEDS_SANCTION_LIMIT");
  });

  it("applies (server-allocated number), and a second HBA while one is active is refused", async () => {
    const r = await apply();
    expect(r.status).toBe(202);
    hbaId = r.body.id;
    const got = await call("GET", `/v1/payroll/advances/${hbaId}`, OFFICER_A, tenant, OFFICER);
    expect(got.body).toMatchObject({ status: "applied", typeCode: "hba", requestedMinor: 20_000_000, interestRateBps: 710, payLevel: 10 });
    expect(got.body.advanceNo).toMatch(/^ADV-\d{4}-000001$/);
    expect(got.body.eligibility).toMatchObject({ eligible: true, ruleProvisional: true });
    const dup = await apply({ requestedMinor: 1_000_000 });
    expect(dup.status).toBe(422);
    expect(dup.body.message).toContain("ACTIVE_ADVANCE_EXISTS");
  });

  it("maker-checker: neither the filer nor the beneficiary employee can sanction; the refusal is audited", async () => {
    // The denied-attempt audit is published queue-first (audit-service consumes it); capture it on the shared queue.
    const publish = vi.spyOn(queue, "publish");
    const byFiler = await call("POST", `/v1/payroll/advances/${hbaId}/sanction`, OFFICER_A, tenant, OFFICER, { remarks: "self" });
    expect(byFiler.status).toBe(403);
    expect(byFiler.body.code).toBe("SELF_SANCTION_FORBIDDEN");
    const byBeneficiary = await call("POST", `/v1/payroll/advances/${hbaId}/sanction`, SELF_ACTOR, tenant, OFFICER, { remarks: "own advance" });
    expect(byBeneficiary.status).toBe(403);
    expect(byBeneficiary.body.code).toBe("SELF_SANCTION_FORBIDDEN");
    const denied = publish.mock.calls.filter(([topic, env]) => topic === "audit.event.record"
      && (env as { payload: Record<string, unknown> }).payload.outcome === "denied" && (env as { payload: Record<string, unknown> }).payload.resourceId === hbaId);
    publish.mockRestore();
    expect(denied).toHaveLength(2);
    expect((denied[0]![1] as { payload: Record<string, unknown> }).payload).toMatchObject({ service: "payroll", action: "sanction", resourceType: "advance", denialCode: "SELF_SANCTION_FORBIDDEN" });
    const still = await call("GET", `/v1/payroll/advances/${hbaId}`, CHECKER_B, tenant, ADMIN);
    expect(still.body.status).toBe("applied");
  });

  it("a different officer sanctions a lower amount; the sanction is audited and emits payroll.advance.sanctioned", async () => {
    const r = await call("POST", `/v1/payroll/advances/${hbaId}/sanction`, CHECKER_B, tenant, ADMIN, { sanctionedMinor: 18_000_000, remarks: "Sanctioned Rs 1.8 lakh against construction estimate" });
    expect(r.status).toBe(202);
    const got = await call("GET", `/v1/payroll/advances/${hbaId}`, CHECKER_B, tenant, ADMIN);
    expect(got.body).toMatchObject({ status: "sanctioned", sanctionedMinor: 18_000_000, sanctionedBy: CHECKER_B, interestInstalments: 60 });
    const ev = await read(tenant, async (tx) => rowsOf(await tx.execute(sql`
      SELECT 1 FROM _outbox.messages WHERE tenant_id = ${tenant}::uuid AND topic = 'payroll.advance.sanctioned'`)));
    expect(ev).toHaveLength(1);
  });

  it("disbursal: the filer may not; another officer does, and the schedule is principal first then interest", async () => {
    const byFiler = await call("POST", `/v1/payroll/advances/${hbaId}/disburse`, OFFICER_A, tenant, OFFICER, { recoveryStartPeriod: "2026-09" });
    expect(byFiler.status).toBe(403);
    expect(byFiler.body.code).toBe("SELF_DISBURSE_FORBIDDEN");
    const bySanctioner = await call("POST", `/v1/payroll/advances/${hbaId}/disburse`, CHECKER_B, tenant, ADMIN, { recoveryStartPeriod: "2026-09" });
    expect(bySanctioner.status).toBe(403);
    expect(bySanctioner.body.code).toBe("SELF_DISBURSE_FORBIDDEN");
    const byBeneficiary = await call("POST", `/v1/payroll/advances/${hbaId}/disburse`, SELF_ACTOR, tenant, ADMIN, { recoveryStartPeriod: "2026-09" });
    expect(byBeneficiary.status).toBe(403);
    expect((await call("GET", `/v1/payroll/advances/${hbaId}`, CHECKER_B, tenant, ADMIN)).body.status).toBe("sanctioned");
    const ok = await call("POST", `/v1/payroll/advances/${hbaId}/disburse`, DISBURSER_C, tenant, ADMIN, { recoveryStartPeriod: "2026-09" });
    expect(ok.status).toBe(202);
    const got = await call("GET", `/v1/payroll/advances/${hbaId}`, CHECKER_B, tenant, ADMIN);
    expect(got.body).toMatchObject({ status: "disbursed", principalOutstandingMinor: 18_000_000, recoveryStartPeriod: "2026-09" });
    const sch = (await call("GET", `/v1/payroll/advances/${hbaId}/schedule`, CHECKER_B, tenant, ADMIN)).body.schedule as Array<Record<string, any>>;
    const principal = sch.filter((s) => s.kind === "principal");
    const interest = sch.filter((s) => s.kind === "interest");
    expect(principal).toHaveLength(12);
    expect(principal.every((s) => s.amountMinor === 1_500_000)).toBe(true);
    expect(principal[0]).toMatchObject({ duePeriod: "2026-09", status: "pending" });
    expect(principal[11]!.duePeriod).toBe("2027-08");
    expect(interest).toHaveLength(60);
    expect(interest[0]!.duePeriod).toBe("2027-09"); // the month after the last principal instalment
    expect(interest.reduce((s, r) => s + r.amountMinor, 0)).toBeGreaterThan(0);
    expect(sch.map((s) => s.seq)).toEqual(Array.from({ length: 72 }, (_, i) => i + 1));
  });

  it("a one-instalment interest-free computer advance is also sanctioned and disbursed for the same period", async () => {
    const a = await call("POST", "/v1/payroll/advances", OFFICER_A, tenant, OFFICER, { employeeId: emp, typeCode: "computer", requestedMinor: 500_000, principalInstalments: 1, purpose: "Laptop for section work" });
    expect(a.status).toBe(202);
    pcId = a.body.id;
    expect((await call("POST", `/v1/payroll/advances/${pcId}/sanction`, CHECKER_B, tenant, ADMIN, { remarks: "Approved against quotation" })).status).toBe(202);
    expect((await call("POST", `/v1/payroll/advances/${pcId}/disburse`, DISBURSER_C, tenant, ADMIN, { recoveryStartPeriod: "2026-09" })).status).toBe(202);
    expect((await call("GET", `/v1/payroll/advances/${pcId}`, CHECKER_B, tenant, ADMIN)).body.status).toBe("disbursed");
  });

  it("the recoveries preview shows what a run for the period will take", async () => {
    const r = await call("GET", "/v1/payroll/advances/recoveries?period=2026-09", OFFICER_A, tenant, OFFICER);
    const rows = r.body.recoveries as Array<Record<string, any>>;
    expect(rows.map((x) => x.remainingMinor).sort((a, b) => a - b)).toEqual([500_000, 1_500_000]);
    expect(((await call("GET", "/v1/payroll/advances/recoveries?period=2026-08", OFFICER_A, tenant, OFFICER)).body.recoveries as unknown[])).toHaveLength(0);
  });

  it("the payroll run for 2026-09 deducts ADVANCE_RECOVERY on the slip, posts the first instalment and reduces the outstanding", async () => {
    runId = randomUUID();
    await queue.publish(COMMANDS.runCreate, {
      messageId: randomUUID(), type: COMMANDS.runCreate, tenantId: tenant, actorId: OFFICER_A, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id: runId, tenantId: tenant, runNo: `RUN-ADV-${tenant.slice(0, 8)}`, month: "2026-09" },
    });
    await drain();
    const run = (await read(tenant, async (tx) => rowsOf(await tx.execute(sql`SELECT status, last_error FROM payroll.payroll_runs WHERE id = ${runId}::uuid`))))[0]!;
    expect(run.status, `run last_error: ${String(run.last_error)}`).not.toBe("failed");

    const slip = (await read(tenant, async (tx) => rowsOf(await tx.execute(sql`SELECT components FROM payroll.payroll_slips WHERE run_id = ${runId}::uuid`))))[0]!;
    const comps = slip.components as Array<{ code: string; amountMinor: number }>;
    expect(comps.find((c) => c.code === "ADVANCE_RECOVERY")?.amountMinor).toBe(1_500_000 + 500_000);

    const hba = (await call("GET", `/v1/payroll/advances/${hbaId}`, CHECKER_B, tenant, ADMIN)).body;
    expect(hba).toMatchObject({ status: "disbursed", principalOutstandingMinor: 16_500_000, interestAccruedMinor: 106_500, interestRecoveredMinor: 0, interestOutstandingMinor: 106_500 });
    const pc = (await call("GET", `/v1/payroll/advances/${pcId}`, CHECKER_B, tenant, ADMIN)).body;
    expect(pc).toMatchObject({ status: "closed", closureReason: "recovered", principalOutstandingMinor: 0 });

    const sch = (await call("GET", `/v1/payroll/advances/${hbaId}/schedule`, CHECKER_B, tenant, ADMIN)).body.schedule as Array<Record<string, any>>;
    expect(sch[0]).toMatchObject({ seq: 1, status: "done", deductedMinor: 1_500_000 });
    expect(sch[1]).toMatchObject({ seq: 2, status: "pending", deductedMinor: 0 });
    const postings = await read(tenant, async (tx) => rowsOf(await tx.execute(sql`
      SELECT advance_id::text AS advance_id, kind, amount_minor::text AS amt, period FROM loans.advance_recovery_postings WHERE run_id = ${runId}::uuid`)));
    expect(postings).toHaveLength(2);
    expect(postings.find((p) => p.advance_id === hbaId)).toMatchObject({ kind: "principal", amt: "1500000", period: "2026-09" });
    const events = await read(tenant, async (tx) => rowsOf(await tx.execute(sql`
      SELECT payload FROM _outbox.messages WHERE tenant_id = ${tenant}::uuid AND topic = 'payroll.advance.recovered'`)));
    expect(events).toHaveLength(2);
    // The next period's preview now offers instalment 2 of the HBA only.
    const next = (await call("GET", "/v1/payroll/advances/recoveries?period=2026-10", OFFICER_A, tenant, OFFICER)).body.recoveries as Array<Record<string, any>>;
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ advanceId: hbaId, seq: 2, remainingMinor: 1_500_000 });
  }, 60_000);

  it("an employee sees only their own advances (no IDOR through the list or the detail)", async () => {
    const other = await call("GET", `/v1/payroll/advances/${hbaId}`, OTHER_ACTOR, tenant, ["employee"]);
    expect(other.status).toBe(403);
    const own = await call("GET", `/v1/payroll/advances?empId=${emp}`, SELF_ACTOR, tenant, ["employee"]);
    expect(own.status).toBe(200);
    expect((own.body.advances as unknown[]).length).toBe(2);
    expect((await call("GET", `/v1/payroll/advances?empId=${emp}`, OTHER_ACTOR, tenant, ["employee"])).status).toBe(403);
  });

  it("unwinding the run puts the recovery back (the closed advance re-opens); foreclosure then closes the HBA", async () => {
    await read(tenant, (tx) => unwindRunRecoveries(tx as never, tenant, runId) as Promise<unknown>);
    const hba = (await call("GET", `/v1/payroll/advances/${hbaId}`, CHECKER_B, tenant, ADMIN)).body;
    expect(hba).toMatchObject({ status: "disbursed", principalOutstandingMinor: 18_000_000, interestAccruedMinor: 0 });
    expect((await call("GET", `/v1/payroll/advances/${pcId}`, CHECKER_B, tenant, ADMIN)).body).toMatchObject({ status: "disbursed", principalOutstandingMinor: 500_000 });

    const quote = (await call("GET", `/v1/payroll/advances/${hbaId}/foreclosure-quote`, CHECKER_B, tenant, ADMIN)).body;
    expect(quote).toMatchObject({ principalMinor: 18_000_000, interestMinor: 106_500, totalMinor: 18_106_500 });

    const noReceipt = await call("POST", `/v1/payroll/advances/${hbaId}/foreclose`, CHECKER_B, tenant, ADMIN, { mode: "lump_sum", reason: "Employee repaying in full" });
    expect(noReceipt.status).toBe(400); // the receipt reference is mandatory
    const r = await call("POST", `/v1/payroll/advances/${hbaId}/foreclose`, CHECKER_B, tenant, ADMIN, { mode: "lump_sum", receiptRef: "CHLN/BPL/2026/0091", period: "2026-09", reason: "Employee repaying in full by challan" });
    expect(r.status).toBe(202);
    const closed = (await call("GET", `/v1/payroll/advances/${hbaId}`, CHECKER_B, tenant, ADMIN)).body;
    expect(closed).toMatchObject({ status: "closed", closureReason: "foreclosed", principalOutstandingMinor: 0, interestRecoveredMinor: 106_500 });
    const sch = (await call("GET", `/v1/payroll/advances/${hbaId}/schedule`, CHECKER_B, tenant, ADMIN)).body.schedule as Array<Record<string, any>>;
    expect(sch.every((s) => s.status === "foreclosed")).toBe(true);
    expect(((await call("GET", "/v1/payroll/advances/recoveries?period=2030-01", OFFICER_A, tenant, OFFICER)).body.recoveries as Array<Record<string, any>>).filter((x) => x.advanceId === hbaId)).toHaveLength(0);
  });
});

describe("employee claims: LTC and CEA by pay level", () => {
  const tenant = randomUUID();
  const emp = randomUUID();
  let ltcId = "";
  let ceaId = "";

  beforeAll(() => {
    H.feed.set(tenant, [employee(emp, "MP-DPT-0077", "Rajendra Prasad Verma", "6700000", 10)]);
    H.actorEmployee.set(SELF_ACTOR, emp);
  });

  const ltcBody = (over: Record<string, unknown> = {}) => ({
    employeeId: emp, claimType: "ltc",
    details: { journeyType: "hometown", journeyDate: "2026-11-10", travellers: 3, actualFareMinor: 4_000_000, destination: "Gorakhpur", ...over },
  });

  it("shows the computed entitlement before anything is stored (level 10: Rs 11,000 per traveller, AC 2-tier)", async () => {
    const r = await call("POST", "/v1/payroll/claims/entitlement-preview", OFFICER_A, tenant, OFFICER, ltcBody());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ payLevel: 10, provisional: true, claimedMinor: 4_000_000, entitlementMinor: 3_300_000, blockYear: "2026-29", entitledClass: "AC 2-tier", issues: [] });
    expect(((await call("GET", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER)).body.claims as unknown[])).toHaveLength(0);
  });

  it("LTC: submit -> verify -> maker-checker sanction (self refused) -> payment recorded as an approved reimbursement", async () => {
    const sub = await call("POST", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER, ltcBody());
    expect(sub.status).toBe(202);
    ltcId = sub.body.id;
    const got = (await call("GET", `/v1/payroll/claims/${ltcId}`, OFFICER_A, tenant, OFFICER)).body;
    expect(got).toMatchObject({ status: "submitted", claimType: "ltc", payLevel: 10, claimedMinor: 4_000_000, entitlementMinor: 3_300_000, blockYear: "2026-29" });
    expect(got.claimNo).toMatch(/^CLM-\d{4}-000001$/);

    // verification is independent too: neither the submitting officer nor the claimant may verify
    const selfVerify = await call("POST", `/v1/payroll/claims/${ltcId}/verify`, OFFICER_A, tenant, OFFICER, { note: "I filed it" });
    expect(selfVerify.status).toBe(403);
    expect(selfVerify.body.code).toBe("SELF_VERIFY_FORBIDDEN");
    expect((await call("POST", `/v1/payroll/claims/${ltcId}/verify`, SELF_ACTOR, tenant, OFFICER, { note: "my own claim" })).status).toBe(403);
    expect((await call("GET", `/v1/payroll/claims/${ltcId}`, OFFICER_A, tenant, OFFICER)).body.status).toBe("submitted");
    // sanction before verification is a conflict, not a silent no-op
    expect((await call("POST", `/v1/payroll/claims/${ltcId}/sanction`, CHECKER_B, tenant, ADMIN, { remarks: "early" })).status).toBe(409);
    expect((await call("POST", `/v1/payroll/claims/${ltcId}/verify`, CHECKER_B, tenant, ADMIN, { note: "Tickets and boarding passes checked" })).status).toBe(202);
    expect((await call("GET", `/v1/payroll/claims/${ltcId}`, OFFICER_A, tenant, OFFICER)).body.status).toBe("verified");

    const byFiler = await call("POST", `/v1/payroll/claims/${ltcId}/sanction`, OFFICER_A, tenant, OFFICER, { remarks: "self" });
    expect(byFiler.status).toBe(403);
    expect(byFiler.body.code).toBe("SELF_SANCTION_FORBIDDEN");
    const byClaimant = await call("POST", `/v1/payroll/claims/${ltcId}/sanction`, SELF_ACTOR, tenant, OFFICER, { remarks: "my own claim" });
    expect(byClaimant.status).toBe(403);
    expect((await call("GET", `/v1/payroll/claims/${ltcId}`, CHECKER_B, tenant, ADMIN)).body.status).toBe("verified");

    const tooMuch = await call("POST", `/v1/payroll/claims/${ltcId}/sanction`, CHECKER_B, tenant, ADMIN, { approvedMinor: 3_300_001, remarks: "above entitlement" });
    expect(tooMuch.status).toBe(422);
    expect((await call("POST", `/v1/payroll/claims/${ltcId}/sanction`, CHECKER_B, tenant, ADMIN, { remarks: "LTC 2026-29 block, home-town journey, fare verified" })).status).toBe(202);
    const sanctioned = (await call("GET", `/v1/payroll/claims/${ltcId}`, CHECKER_B, tenant, ADMIN)).body;
    expect(sanctioned).toMatchObject({ status: "sanctioned", approvedMinor: 3_300_000, sanctionedBy: CHECKER_B });

    expect((await call("POST", `/v1/payroll/claims/${ltcId}/record-payment`, OFFICER_A, tenant, OFFICER, { period: "2026-12" })).status).toBe(202);
    const paid = (await call("GET", `/v1/payroll/claims/${ltcId}`, CHECKER_B, tenant, ADMIN)).body;
    expect(paid).toMatchObject({ status: "payment_recorded", paymentPeriod: "2026-12" });
    const reimb = (await read(tenant, async (tx) => rowsOf(await tx.execute(sql`
      SELECT category, amount_minor::text AS amt, period, status, bill_ref FROM payroll.payroll_reimbursements WHERE id = ${paid.reimbursementId}::uuid`))))[0]!;
    expect(reimb).toMatchObject({ category: "lta", amt: "3300000", period: "2026-12", status: "approved", bill_ref: got.claimNo });
    const ex = await read(tenant, async (tx) => rowsOf(await tx.execute(sql`SELECT ltc_type, approved_fare_minor::text AS fare, block_year FROM payroll.ltc_exemptions WHERE claim_id = ${ltcId}::uuid`)));
    expect(ex).toEqual([{ ltc_type: "hometown", fare: "3300000", block_year: "2026-29" }]);
    for (const topic of ["payroll.claim.sanctioned", "payroll.claim.payment_recorded"]) {
      const ev = await read(tenant, async (tx) => rowsOf(await tx.execute(sql`SELECT 1 FROM _outbox.messages WHERE tenant_id = ${tenant}::uuid AND topic = ${topic}`)));
      expect(ev, topic).toHaveLength(1);
    }
    // recording the payment twice must not create a second reimbursement
    await call("POST", `/v1/payroll/claims/${ltcId}/record-payment`, OFFICER_A, tenant, OFFICER, {});
    const n = await read(tenant, async (tx) => rowsOf(await tx.execute(sql`SELECT count(*)::int AS n FROM payroll.payroll_reimbursements WHERE tenant_id = ${tenant}::uuid`)));
    expect(n[0]!.n).toBe(1);
  });

  it("LTC block limit: a third home-town journey in the same block is refused", async () => {
    expect((await call("POST", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER, ltcBody({ journeyDate: "2027-05-12", actualFareMinor: 1_000_000, travellers: 1 }))).status).toBe(202);
    const third = await call("POST", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER, ltcBody({ journeyDate: "2028-05-12", actualFareMinor: 1_000_000, travellers: 1 }));
    expect(third.status).toBe(422);
    expect(third.body.message).toContain("LTC_BLOCK_LIMIT_REACHED");
  });

  it("CEA: tuition capped at Rs 27,000 per child per year; submit -> verify -> sanction -> payment; a duplicate child-year is refused", async () => {
    const body = (child: string, tuition = 3_200_000) => ({ employeeId: emp, claimType: "cea", details: { childRef: child, academicYear: "2026-27", tuitionFeesMinor: tuition, hostelExpenseMinor: 0 } });
    const sub = await call("POST", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER, body("Ananya Verma"));
    expect(sub.status).toBe(202);
    ceaId = sub.body.id;
    const got = (await call("GET", `/v1/payroll/claims/${ceaId}`, OFFICER_A, tenant, OFFICER)).body;
    expect(got).toMatchObject({ claimType: "cea", claimedMinor: 3_200_000, entitlementMinor: 2_700_000, academicYear: "2026-27", childRef: "ananya verma", payLevel: 10 });
    expect((await call("POST", `/v1/payroll/claims/${ceaId}/verify`, CHECKER_B, tenant, ADMIN, { note: "Fee receipts from Kendriya Vidyalaya verified" })).status).toBe(202);
    expect((await call("POST", `/v1/payroll/claims/${ceaId}/sanction`, OFFICER_A, tenant, OFFICER, { remarks: "self" })).status).toBe(403);
    expect((await call("POST", `/v1/payroll/claims/${ceaId}/sanction`, CHECKER_B, tenant, ADMIN, { remarks: "CEA 2026-27 sanctioned at the annual cap" })).status).toBe(202);
    expect((await call("POST", `/v1/payroll/claims/${ceaId}/record-payment`, CHECKER_B, tenant, ADMIN, { period: "2026-12" })).status).toBe(202);
    const paid = (await call("GET", `/v1/payroll/claims/${ceaId}`, CHECKER_B, tenant, ADMIN)).body;
    expect(paid).toMatchObject({ status: "payment_recorded", approvedMinor: 2_700_000 });
    const reimb = (await read(tenant, async (tx) => rowsOf(await tx.execute(sql`SELECT category, amount_minor::text AS amt, status FROM payroll.payroll_reimbursements WHERE id = ${paid.reimbursementId}::uuid`))))[0]!;
    expect(reimb).toEqual({ category: "other", amt: "2700000", status: "approved" });

    const dup = await call("POST", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER, body("Ananya Verma"));
    expect(dup.status).toBe(422);
    expect(dup.body.message).toContain("CEA_DUPLICATE");
    // the same child typed differently is still the same child (case / spacing must not dodge the guard)
    const dup2 = await call("POST", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER, body("  ANANYA    verma "));
    expect(dup2.status).toBe(422);
    expect(dup2.body.message).toContain("CEA_DUPLICATE");
    expect((await call("POST", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER, { ...body("Kabir Verma"), details: { childRef: "Kabir Verma", academicYear: "2026-28", tuitionFeesMinor: 100_000, hostelExpenseMinor: 0 } })).status).toBe(400);
    expect((await call("POST", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER, body("Kabir Verma"))).status).toBe(202);
    const third = await call("POST", "/v1/payroll/claims", OFFICER_A, tenant, OFFICER, body("Third Child"));
    expect(third.status).toBe(422);
    expect(third.body.message).toContain("CEA_MAX_CHILDREN_REACHED");
  });

  it("a tenant rule override replaces the provisional default and is audited (CEA annual cap Rs 30,000)", async () => {
    const put = await call("PUT", "/v1/payroll/claim-rules/CEA_PER_CHILD_ANNUAL", CHECKER_B, tenant, ADMIN, {
      rows: [{ payLevelFrom: 1, payLevelTo: 18, value: 3_000_000, textValue: null }], changeReason: "Ratified per Finance circular 14/2026",
    });
    expect(put.status).toBe(202);
    expect((await call("PUT", "/v1/payroll/claim-rules/CEA_PER_CHILD_ANNUAL", OFFICER_A, tenant, OFFICER, { rows: [{ payLevelFrom: 1, payLevelTo: 18, value: 1, textValue: null }], changeReason: "not allowed for an officer" })).status).toBe(403);
    const r = await call("POST", "/v1/payroll/claims/entitlement-preview", OFFICER_A, tenant, OFFICER,
      { employeeId: emp, claimType: "cea", details: { childRef: "Diya Verma", academicYear: "2027-28", tuitionFeesMinor: 3_200_000, hostelExpenseMinor: 0 } });
    // CEA also consults CEA_HOSTEL_PER_CHILD_ANNUAL and CEA_MAX_CHILDREN, still unratified defaults, so the claim stays provisional
    expect(r.body).toMatchObject({ entitlementMinor: 3_000_000, provisional: true });
    const rules = (await call("GET", "/v1/payroll/claim-rules", OFFICER_A, tenant, OFFICER)).body.rules as Array<Record<string, any>>;
    expect(rules.find((x) => x.ruleCode === "CEA_PER_CHILD_ANNUAL")).toMatchObject({ value: 3_000_000, provisional: false });
    expect(rules.find((x) => x.ruleCode === "TADA_DAILY_ALLOWANCE")!.provisional).toBe(true);
    // provisional follows the rules a claim actually used: an LTC claim does not touch the CEA override, so it is still provisional
    const ltc = await call("POST", "/v1/payroll/claims/entitlement-preview", OFFICER_A, tenant, OFFICER, ltcBody({ journeyDate: "2030-01-05" }));
    expect(ltc.body.provisional).toBe(true);
    // a partial override (levels 1-5 only) would leave levels 6-18 uncomputable: it is refused at the route
    const partial = await call("PUT", "/v1/payroll/claim-rules/CEA_PER_CHILD_ANNUAL", CHECKER_B, tenant, ADMIN, {
      rows: [{ payLevelFrom: 1, payLevelTo: 5, value: 3_000_000, textValue: null }], changeReason: "Partial override must be rejected",
    });
    expect(partial.status).toBe(400);
    expect(JSON.stringify(partial.body)).toContain("pay levels 1-18");
  });

  it("the payroll run for the payment period pays both sanctioned claims as reimbursement earnings, exactly once", async () => {
    await read(tenant, async (tx) => {
      await tx.execute(sql`INSERT INTO payroll.dearness_allowance_rates (tenant_id, effective_from, rate_bps) VALUES (${tenant}::uuid, '2026-01-01'::date, 5000)`);
      await tx.execute(sql`INSERT INTO payroll.payroll_professional_tax (tenant_id, state_code, slab_from_minor, slab_to_minor, pt_amount_minor) VALUES (${tenant}::uuid, 'MP', 0, 999999999999, 20000)`);
    });
    const runId = randomUUID();
    await queue.publish(COMMANDS.runCreate, {
      messageId: randomUUID(), type: COMMANDS.runCreate, tenantId: tenant, actorId: OFFICER_A, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id: runId, tenantId: tenant, runNo: `RUN-CLM-${tenant.slice(0, 8)}`, month: "2026-12" },
    });
    await drain();
    const run = (await read(tenant, async (tx) => rowsOf(await tx.execute(sql`SELECT status, last_error FROM payroll.payroll_runs WHERE id = ${runId}::uuid`))))[0]!;
    expect(run.status, `run last_error: ${String(run.last_error)}`).not.toBe("failed");
    const slip = (await read(tenant, async (tx) => rowsOf(await tx.execute(sql`SELECT components FROM payroll.payroll_slips WHERE run_id = ${runId}::uuid`))))[0]!;
    const reimb = (slip.components as Array<{ code: string; amountMinor: number }>).filter((c) => c.code === "REIMB").map((c) => c.amountMinor).sort((a, b) => a - b);
    expect(reimb).toEqual([2_700_000, 3_300_000]);
    const consumed = await read(tenant, async (tx) => rowsOf(await tx.execute(sql`
      SELECT status FROM payroll.payroll_reimbursements WHERE tenant_id = ${tenant}::uuid AND paid_in_run_id = ${runId}::uuid`)));
    expect(consumed).toEqual([{ status: "paid" }, { status: "paid" }]);
  }, 60_000);
});

describe("foreclosure vs a payroll run, and unwinding a run after foreclosure", () => {
  const tenant = randomUUID();
  const emp = randomUUID();
  let advId = "";
  const runId = randomUUID();

  beforeAll(async () => {
    H.feed.set(tenant, [employee(emp, "MP-EST-0210", "Suresh Kulkarni", "5200000", 9)]);
    const a = await call("POST", "/v1/payroll/advances", OFFICER_A, tenant, OFFICER, { employeeId: emp, typeCode: "computer", requestedMinor: 1_000_000, principalInstalments: 4, purpose: "Desktop for the estate section" });
    advId = a.body.id;
    await call("POST", `/v1/payroll/advances/${advId}/sanction`, CHECKER_B, tenant, ADMIN, { remarks: "Approved against GeM quotation" });
    await call("POST", `/v1/payroll/advances/${advId}/disburse`, DISBURSER_C, tenant, ADMIN, { recoveryStartPeriod: "2026-09" });
  });

  it("foreclose waits for an in-flight run and quotes AFTER it: principal is never over-recovered", async () => {
    let locked!: () => void;
    const lockedP = new Promise<void>((r) => { locked = r; });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // A payroll run that has locked the schedule rows and posted a PARTIAL instalment (Rs 1,000 of Rs 2,500) but not committed.
    const run = read(tenant, async (tx) => {
      const due = await collectDueRecoveries(tx as never, tenant, emp, "2026-09");
      expect(due).toHaveLength(1);
      await tx.execute(sql`
        INSERT INTO loans.advance_recovery_postings (id, tenant_id, advance_id, schedule_id, run_id, kind, amount_minor, period, source, created_by)
        VALUES (${randomUUID()}::uuid, ${tenant}::uuid, ${advId}::uuid, ${due[0]!.scheduleId}::uuid, ${runId}::uuid, 'principal', 100000, '2026-09', 'payroll', ${OFFICER_A}::uuid)`);
      locked();
      await gate;
      await recomputeAdvance(tx as never, tenant, advId);
    });
    await lockedP;
    const res = await app.inject({ method: "POST", url: `/v1/payroll/advances/${advId}/foreclose`, headers: auth(CHECKER_B, tenant, ADMIN),
      payload: { mode: "lump_sum", receiptRef: "CHLN/BPL/2026/0144", period: "2026-09", reason: "Employee repaying the balance by challan" } });
    expect(res.statusCode).toBe(202);
    const foreclosing = drain();
    await new Promise((r) => setTimeout(r, 700)); // the foreclose handler is parked on the run's schedule lock
    release();
    await run;
    await foreclosing;
    const sums = (await read(tenant, async (tx) => rowsOf(await tx.execute(sql`
      SELECT COALESCE(SUM(amount_minor) FILTER (WHERE kind = 'principal'), 0)::text AS principal FROM loans.advance_recovery_postings WHERE advance_id = ${advId}::uuid`))))[0]!;
    expect(sums.principal).toBe("1000000"); // exactly the sanctioned amount, never more
    expect((await call("GET", `/v1/payroll/advances/${advId}`, CHECKER_B, tenant, ADMIN)).body).toMatchObject({ status: "closed", closureReason: "foreclosed", principalOutstandingMinor: 0 });
  }, 60_000);

  it("unwinding the run after the foreclosure re-queues the restored amount instead of stranding the advance", async () => {
    await read(tenant, (tx) => unwindRunRecoveries(tx as never, tenant, runId) as Promise<unknown>);
    const adv = (await call("GET", `/v1/payroll/advances/${advId}`, CHECKER_B, tenant, ADMIN)).body;
    expect(adv).toMatchObject({ status: "disbursed", principalOutstandingMinor: 100_000 });
    const due = (await call("GET", "/v1/payroll/advances/recoveries?period=2026-09", OFFICER_A, tenant, OFFICER)).body.recoveries as Array<Record<string, any>>;
    expect(due.filter((d) => d.advanceId === advId).map((d) => d.remainingMinor)).toEqual([100_000]);
    // idempotent: a second unwind changes nothing
    await read(tenant, (tx) => unwindRunRecoveries(tx as never, tenant, runId) as Promise<unknown>);
    expect(((await call("GET", "/v1/payroll/advances/recoveries?period=2026-09", OFFICER_A, tenant, OFFICER)).body.recoveries as unknown[])).toHaveLength(1);
  });
});
