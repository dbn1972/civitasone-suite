/**
 * UAT: an employee in a run's scope that the run leaves out is no longer dropped silently. Real DB + real run
 * consumer (HRMS feed mocked): a consultant on the invoice payment route (and a flagged-ineligible employee) get
 * no slip and the run records an EMPLOYEES_EXCLUDED_BY_PAYMENT_ROUTE warning naming them; the payroll employee is paid.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { signToken } from "@civitasone/auth";

vi.mock("../src/shared/hrms-client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/shared/hrms-client.js")>();
  return { ...actual, fetchPayrollInput: vi.fn(), fetchEmployeeSummaries: vi.fn(async () => new Map()) };
});
import { fetchPayrollInput } from "../src/shared/hrms-client.js";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { registerPayrollConsumers } from "../src/modules/payroll/consumer.js";
import { annualTaxFromTaxableMinor, stdDeduction, trueUpTdsMinor } from "../src/modules/tax/engine.js";
import type { FastifyInstance } from "fastify";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = randomUUID();
const ACTOR = randomUUID();
const STRUCTURE = randomUUID();
const DEPT = randomUUID();
const MONTH = "2026-08"; // 31 days; FY 2026-27, 8 months left including August
const D = 31;
const ids = { reg: randomUUID(), consultant: randomUUID(), inelig: randomUUID() };

// Basic Rs 1,00,000; DA 55% = 55,000; HRA (X, DA >= 50%) 30% = 30,000; TA (structure, fixed) 3,600.
const BASIC = 100_000, DA = 55_000, HRA = 30_000, TA = 3_600;
const GROSS = BASIC + DA + HRA + TA;

const tok = (roles: string[]) => signToken({ sub: ACTOR, tid: TENANT, roles, sid: "n5" }, SECRET, 3600);
const hdr = () => ({ authorization: `Bearer ${tok(["payroll_admin"])}`, "content-type": "application/json" });
const asTenant = <T>(fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>) =>
  runWithTenant(TENANT, () => db.transaction(fn));
const q = async (s: ReturnType<typeof sql>) => (await asTenant((tx) => tx.execute(s))) as unknown as Array<Record<string, unknown>>;

const employee = (id: string, no: string, dateOfJoining: string, extra: Record<string, unknown> = {}) => ({
  id, employeeNo: no, fullName: no, basicMinor: String(BASIC * 100), dateOfJoining, payStructureId: null,
  bankAccountNo: null, bankIfsc: null, pan: null, uan: null, pran: null, cityClass: "X", taxRegime: "new",
  departmentId: DEPT, pensionScheme: "NPS", paymentRoute: "payroll", eligibleForPayroll: true,
  statutoryPf: true, statutoryEsi: true, statutoryNps: true, ...extra,
});

const FEED = [
  employee(ids.reg, "EX-REG", "2020-01-01"),
  employee(ids.consultant, "EX-CONS", "2020-01-01", { paymentRoute: "invoice" }),
  employee(ids.inelig, "EX-INEL", "2020-01-01", { eligibleForPayroll: false }),
];

let app: FastifyInstance;
let slips: Map<string, { gross: number; tds: number; comps: Record<string, number> }>;
let runId: string;

async function settle(id: string): Promise<{ status: string; last_error: string | null }> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    await new Promise((r) => setTimeout(r, 250));
    const [run] = await q(sql`SELECT status, last_error FROM payroll.payroll_runs WHERE id = ${id}::uuid`);
    const regs = await q(sql`SELECT 1 FROM payroll.payroll_register WHERE run_id = ${id}::uuid LIMIT 1`);
    if (run?.status === "failed" || regs.length > 0) return run as { status: string; last_error: string | null };
    if (Date.now() > deadline) throw new Error("run did not settle");
  }
}

beforeAll(async () => {
  const rawSubscribe = queue.subscribe.bind(queue);
  (queue as unknown as { subscribe: typeof queue.subscribe }).subscribe = ((topic: string, handler: (msg: { tenantId: string }) => Promise<void>) =>
    rawSubscribe(topic, (msg: { tenantId: string }) => runWithTenant(msg.tenantId, () => handler(msg)))) as unknown as typeof queue.subscribe;
  registerPayrollConsumers(queue);
  await queue.start();
  app = await buildApp();
  await asTenant(async (tx) => {
    await tx.execute(sql`INSERT INTO payroll.dearness_allowance_rates (tenant_id, effective_from, rate_bps) VALUES (${TENANT}::uuid, ${"2026-01-01"}, 5500)`);
    await tx.execute(sql`INSERT INTO payroll.payroll_structures (id, tenant_id, name, is_default, status, created_by, updated_by) VALUES (${STRUCTURE}::uuid, ${TENANT}::uuid, ${"N5"}, true, ${"active"}, ${ACTOR}::uuid, ${ACTOR}::uuid)`);
    await tx.execute(sql`INSERT INTO payroll.payroll_components (tenant_id, structure_id, code, name, component_type, fixed_minor, created_by, updated_by) VALUES (${TENANT}::uuid, ${STRUCTURE}::uuid, ${"TA"}, ${"Transport Allowance"}, ${"earning"}, ${TA * 100}, ${ACTOR}::uuid, ${ACTOR}::uuid)`);
  });
  vi.mocked(fetchPayrollInput).mockResolvedValue({ month: MONTH, employees: FEED, lopDays: {}, overtimeHours: {} } as unknown as Awaited<ReturnType<typeof fetchPayrollInput>>);
  const res = await app.inject({ method: "POST", url: "/v1/payroll/runs", headers: hdr(), payload: { runNo: "EX-AUG", month: MONTH, structureId: STRUCTURE } });
  expect([201, 202]).toContain(res.statusCode);
  runId = res.json().data?.id ?? res.json().id;
  const run = await settle(runId);
  expect(run.status, run.last_error ?? "").not.toBe("failed");
  const rows = await q(sql`SELECT employee_id::text AS id, gross_minor::text AS gross, tds_minor::text AS tds, components FROM payroll.payroll_slips WHERE run_id = ${runId}::uuid`);
  slips = new Map(rows.map((r) => {
    const comps: Record<string, number> = {};
    for (const c of r.components as Array<{ code: string; amountMinor: number }>) comps[c.code] = (comps[c.code] ?? 0) + Number(c.amountMinor) / 100;
    return [String(r.id), { gross: Number(r.gross) / 100, tds: Number(r.tds) / 100, comps }];
  }));
});

afterAll(async () => {
  await asTenant(async (tx) => {
    for (const t of ["statutory.payroll_pf", "statutory.payroll_esi", "statutory.payroll_tds", "statutory.payroll_gpf", "statutory.payroll_nps",
      "payroll.payroll_run_employee_claims", "payroll.payroll_register", "payroll.payroll_slips", "payroll.payroll_runs",
      "payroll.payroll_components", "payroll.payroll_structures", "payroll.dearness_allowance_rates"]) {
      await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${TENANT}::uuid`).catch(() => undefined);
    }
  });
  await app.close();
  await sqlClient.end();
});

const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
void near; void GROSS; void D;

describe("UAT: in-scope employees left out of a run are surfaced, not silent", () => {
  it("pays only the payroll-route employee", () => {
    expect([...slips.keys()]).toEqual([ids.reg]);
  });
  it("records which employees were excluded by the payment route / eligibility, and why", async () => {
    const rows = await q(sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${TENANT}::uuid AND topic = 'audit.event.record'
      AND payload->>'resourceId' = ${runId} AND payload->>'code' = 'EMPLOYEES_EXCLUDED_BY_PAYMENT_ROUTE'`);
    expect(rows).toHaveLength(1);
    const w = rows[0]!.payload as { count: number; employees: Array<{ employee: string; reason: string }> };
    expect(w.count).toBe(2);
    expect(Object.fromEntries(w.employees.map((e) => [e.employee, e.reason]))).toEqual({
      "EX-CONS": "payment_route_invoice", "EX-INEL": "not_eligible_for_payroll",
    });
  });
});
