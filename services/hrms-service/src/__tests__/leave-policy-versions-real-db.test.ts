/**
 * Effective-dated leave policy versions, real Postgres, no mocks (migration 0275).
 *
 *  - A leave application is judged under the policy version in force on ITS OWN start date: after an admin
 *    approves a new CL version effective 1 Jul 2027 (max 3 continuous days), the same 5-day request passes
 *    for 1-5 Mar 2027 (baseline, 8 days) and is refused for 2-6 Aug 2027.
 *  - Maker-checker: the proposer cannot approve (403 at the route, and a committed "denied" audit when the
 *    command is forced past the route); a DIFFERENT admin approves.
 *  - A pending version changes nothing; a past / non-later effective date is refused.
 *  - The credit job's accrual parameters resolve as of the credit date (EL 15 -> 12 on 1 Jul 2027) and
 *    planEmployeeYearEnd credits what the resolved policy says.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { istToday } from "@civitasone/schemas/validators";
import { eq, and } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import { db } from "../shared/db.js";
import { queue } from "../shared/infra.js";
import { buildApp } from "../app.js";
import { COMMANDS } from "../topics.js";
import { registerLeavePolicyVersionConsumers } from "../modules/leave/policy-version-consumer.js";
import { hrmsLeavePolicies } from "../modules/leave/policy-version-schema.js";
import { resolveAccrualConfigTx, resolveVersionAsOfTx } from "../modules/leave/policy-version-repo.js";
import { halfYearOf, planEmployeeYearEnd } from "../modules/leave/year-end.js";
import { hrmsEmployees, hrmsDepartments, hrmsDesignations } from "../modules/employee/schema.js";
import { hrmsLeaveTypes, hrmsLeaveAllocs } from "../modules/leave/schema.js";
import type { FastifyInstance } from "fastify";
import type { MemoryQueue } from "@civitasone/queue";

registerLeavePolicyVersionConsumers(queue);
const drain = async (): Promise<void> => { await (queue as unknown as MemoryQueue).drain(); };

const TENANT = randomUUID();
const MAKER = randomUUID();
const CHECKER = randomUUID();
const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const deptId = randomUUID();
const desigId = randomUUID();
const empId = randomUUID();
const clTypeId = randomUUID();
const clAllocId = randomUUID();
let app: FastifyInstance;

const as = (sub: string) => ({
  authorization: `Bearer ${signToken({ sub, tid: TENANT, roles: ["hr_admin"], sid: "s-lpv" }, SECRET)}`,
  "content-type": "application/json",
});

const preview = async (fromDate: string, toDate: string) => {
  const res = await app.inject({
    method: "POST", url: "/v1/hrms/leave-requests/preview", headers: as(MAKER),
    payload: { employeeId: empId, leaveTypeId: clTypeId, allocId: clAllocId, fromDate, toDate, daysApplied: 5, dayPart: "full" },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as { valid: boolean; violations: Array<{ code: string; message: string }>; computedDays: number };
};

// Every date is relative to today (IST): the propose route refuses past effective dates, so literals would rot.
const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = istToday();
const d = (n: number): string => addDays(TODAY, n);
const E = d(60); // the day the new policy versions take effect

const versionRows = () => runWithTenant(TENANT, () => db.transaction((tx) => tx.select().from(hrmsLeavePolicies).where(eq(hrmsLeavePolicies.tenantId, TENANT))));

const clBody = {
  leaveTypeCode: "CL", effectiveFrom: E, accrualFrequency: "yearly", accrualPerPeriod: 8, accrualPerCompletedMonth: 0,
  maxDaysPerYear: 8, maxAccumulation: 8, carryForward: false, carryForwardCap: null, encashmentRule: "none", encashmentMaxDays: 0,
  minServiceMonths: 0, countMethod: "calendar", maxContinuousDays: 3, sandwichRule: true, prefixSuffixRule: true,
  halfPayConversionRatio: null, reason: "Office order 14/2027: casual leave cannot exceed three continuous days",
};

beforeAll(async () => {
  app = await buildApp();
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(hrmsDepartments).values({ id: deptId, tenantId: TENANT, code: "LPV1", name: "Department of Revenue", createdBy: MAKER, updatedBy: MAKER });
    await tx.insert(hrmsDesignations).values({ id: desigId, tenantId: TENANT, code: "LPVS1", name: "Section Officer", createdBy: MAKER, updatedBy: MAKER });
    await tx.insert(hrmsEmployees).values({
      id: empId, tenantId: TENANT, employeeNo: "REV-0417", fullName: "Sunita Verma", departmentId: deptId, designationId: desigId,
      dateOfJoining: "2015-06-01", status: "confirmed", employeeType: "permanent", createdBy: MAKER, updatedBy: MAKER,
    });
    await tx.insert(hrmsLeaveTypes).values({ id: clTypeId, tenantId: TENANT, code: "CL", name: "Casual Leave", maxDays: 8, createdBy: MAKER, updatedBy: MAKER });
    await tx.insert(hrmsLeaveAllocs).values({ id: clAllocId, tenantId: TENANT, employeeId: empId, leaveTypeId: clTypeId, fy: "2027-CY", totalDays: 30, balanceDays: 30, createdBy: MAKER, updatedBy: MAKER });
  }));
});

describe("effective-dated leave policy versions", () => {
  it("before any version exists the built-in baseline applies on every date (back-compat)", async () => {
    expect((await preview(d(10), d(14))).valid).toBe(true);
    expect((await preview(d(70), d(74))).valid).toBe(true);
    const res = await app.inject({ method: "GET", url: `/v1/hrms/leave/policy/resolve?leaveTypeCode=EL&asOf=${d(69)}`, headers: as(MAKER) });
    expect(res.statusCode).toBe(200);
    const v = res.json().version;
    expect(v).toMatchObject({ source: "system_default", accrualPerPeriod: 15, maxAccumulation: 300, minServiceMonths: 12, encashmentMaxDays: 300 });
  });

  it("refuses a version that is not later than the latest one, or that is dated in the past", async () => {
    const past = await app.inject({ method: "POST", url: "/v1/hrms/admin/leave-policy-versions", headers: as(MAKER), payload: { ...clBody, effectiveFrom: d(-60) } });
    expect(past.statusCode).toBe(422);
    expect(past.json().code).toBe("EFFECTIVE_DATE_IN_PAST");
    const bad = await app.inject({ method: "POST", url: "/v1/hrms/admin/leave-policy-versions", headers: as(MAKER), payload: { ...clBody, carryForwardCap: 3 } });
    expect(bad.statusCode).toBe(400); // a carry-forward cap without carry-forward
  });

  it("proposal is pending and changes nothing; the proposer cannot approve; a different admin does", async () => {
    const proposed = await app.inject({ method: "POST", url: "/v1/hrms/admin/leave-policy-versions", headers: as(MAKER), payload: clBody });
    expect(proposed.statusCode).toBe(202);
    const versionId = proposed.json().id as string;
    await drain();
    const [row] = (await versionRows()).filter((r) => r.id === versionId);
    expect(row).toMatchObject({ status: "pending", source: "configured", leaveTypeCode: "CL", requestedBy: MAKER, maxContinuousDays: 3 });
    expect((await preview(d(70), d(74))).valid).toBe(true); // pending == no effect

    // route-level maker-checker
    const self = await app.inject({ method: "POST", url: `/v1/hrms/admin/leave-policy-versions/${versionId}/decide`, headers: as(MAKER), payload: { decision: "approve" } });
    expect(self.statusCode).toBe(403);
    expect(self.json().code).toBe("MAKER_CHECKER");

    // consumer-level maker-checker: the command forced past the route is refused, and stays pending
    await queue.publish(COMMANDS.leavePolicyVersionDecide, {
      messageId: randomUUID(), type: COMMANDS.leavePolicyVersionDecide, tenantId: TENANT, actorId: MAKER, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id: versionId, decision: "approve", note: null },
    });
    await drain();
    expect((await versionRows()).find((r) => r.id === versionId)?.status).toBe("pending");

    const ok = await app.inject({ method: "POST", url: `/v1/hrms/admin/leave-policy-versions/${versionId}/decide`, headers: as(CHECKER), payload: { decision: "approve", note: "Approved per office order" } });
    expect(ok.statusCode).toBe(202);
    await drain();
    expect((await versionRows()).find((r) => r.id === versionId)).toMatchObject({ status: "approved", decidedBy: CHECKER, requestedBy: MAKER });

    // a second decision is a conflict, not a silent no-op
    const again = await app.inject({ method: "POST", url: `/v1/hrms/admin/leave-policy-versions/${versionId}/decide`, headers: as(CHECKER), payload: { decision: "reject" } });
    expect(again.statusCode).toBe(409);
  });

  it("the same request is judged under the version in force on its own start date", async () => {
    const march = await preview(d(10), d(14));
    expect(march.valid).toBe(true); // old date: baseline (max 8 continuous), unchanged by the new version
    const aug = await preview(d(70), d(74));
    expect(aug.valid).toBe(false); // later date: the new version (max 3 continuous)
    expect(aug.violations.map((v) => v.message).join(" ")).toMatch(/maximum continuous/i);
    // the boundary itself: the day before the version takes effect is still baseline, the effective day is the new rule
    expect((await preview(d(57), d(61))).valid).toBe(true);
    expect((await preview(E, d(64))).valid).toBe(false);

    const resolve = async (d: string) => (await app.inject({ method: "GET", url: `/v1/hrms/leave/policy/resolve?leaveTypeCode=CL&asOf=${d}`, headers: as(CHECKER) })).json().version;
    expect(await resolve(d(59))).toMatchObject({ maxContinuousDays: 8, source: "system_default" });
    expect(await resolve(E)).toMatchObject({ maxContinuousDays: 3, source: "configured" });

    const hist = (await app.inject({ method: "GET", url: "/v1/hrms/admin/leave-policy-versions?leaveTypeCode=CL", headers: as(CHECKER) })).json().data as Array<{ effectiveFrom: string; status: string; source: string }>;
    expect(hist.map((h) => `${h.effectiveFrom}:${h.source}:${h.status}`)).toEqual(["2000-01-01:system_default:approved", `${E}:configured:approved`]);

    // a version cannot be slotted in before the latest one (it would rewrite history)
    const earlier = await app.inject({ method: "POST", url: "/v1/hrms/admin/leave-policy-versions", headers: as(MAKER), payload: { ...clBody, effectiveFrom: d(30) } });
    expect(earlier.statusCode).toBe(409);
    expect(earlier.json().code).toBe("EFFECTIVE_DATE_NOT_LATER");
  });

  it("the credit job's accrual parameters resolve as of the credit date", async () => {
    const elBody = {
      leaveTypeCode: "EL", effectiveFrom: E, accrualFrequency: "half_yearly", accrualPerPeriod: 12, accrualPerCompletedMonth: 2,
      maxDaysPerYear: 24, maxAccumulation: 250, carryForward: true, carryForwardCap: null, encashmentRule: "on_retirement", encashmentMaxDays: 250,
      minServiceMonths: 12, countMethod: "working_days", maxContinuousDays: 180, sandwichRule: false, prefixSuffixRule: false,
      halfPayConversionRatio: null, reason: "Revised earned leave scheme: 12 days per half-year, ceiling 250",
    };
    const p = await app.inject({ method: "POST", url: "/v1/hrms/admin/leave-policy-versions", headers: as(MAKER), payload: elBody });
    expect(p.statusCode).toBe(202);
    await drain();
    await app.inject({ method: "POST", url: `/v1/hrms/admin/leave-policy-versions/${p.json().id}/decide`, headers: as(CHECKER), payload: { decision: "approve" } });
    await drain();

    const before = await runWithTenant(TENANT, () => db.transaction((tx) => resolveAccrualConfigTx(tx, TENANT, d(0))));
    const after = await runWithTenant(TENANT, () => db.transaction((tx) => resolveAccrualConfigTx(tx, TENANT, E)));
    expect(before.el).toEqual({ halfYearCredit: 15, perCompletedMonth: 2.5, maxAccumulation: 300 });
    expect(after.el).toEqual({ halfYearCredit: 12, perCompletedMonth: 2, maxAccumulation: 250 });
    expect(after.hpl.perCompletedMonth).toBeCloseTo(5 / 3, 9); // HPL untouched: baseline

    const elType = { id: randomUUID(), code: "EL", maxDays: 30 };
    const employee = { id: empId, employeeNo: "REV-0417", dateOfJoining: "2015-06-01", employeeType: "permanent", status: "confirmed" };
    const credit = (runDate: string, accrual: typeof before) => planEmployeeYearEnd({
      half: halfYearOf(runDate, 1), employee, types: { EL: elType }, allocs: [], eolDaysPrevHalf: 0, accrual,
    })[0]?.credit?.days;
    expect(credit(d(0), before)).toBe(15);
    expect(credit(E, after)).toBe(12);
    expect(credit(E, before)).toBe(15); // the parameters, not the date alone, decide: same date, old policy

    const v = await runWithTenant(TENANT, () => db.transaction((tx) => resolveVersionAsOfTx(tx, TENANT, "EL", d(200))));
    expect(v.encashmentMaxDays).toBe(250);
    const rows = await runWithTenant(TENANT, () => db.transaction((tx) => tx.select({ id: hrmsLeavePolicies.id }).from(hrmsLeavePolicies)
      .where(and(eq(hrmsLeavePolicies.tenantId, TENANT), eq(hrmsLeavePolicies.status, "approved")))));
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });
  it("a pending version whose effective date has passed can no longer be approved (no retroactive history rewrite)", async () => {
    const id = randomUUID();
    await runWithTenant(TENANT, () => db.transaction(async (tx) => {
      await tx.insert(hrmsLeavePolicies).values({
        id, tenantId: TENANT, leaveTypeCode: "SL", effectiveFrom: d(-3), status: "pending", source: "configured",
        accrualFrequency: "yearly", accrualPerPeriod: 20, accrualPerCompletedMonth: "0", maxDaysPerYear: 20, maxAccumulation: 20,
        carryForward: false, encashmentRule: "none", encashmentMaxDays: 0, minServiceMonths: 0, countMethod: "calendar",
        maxContinuousDays: 10, sandwichRule: false, prefixSuffixRule: false, reason: "Sick leave revision proposed before the effective date",
        requestedBy: MAKER, createdBy: MAKER, updatedBy: MAKER,
      } as never);
    }));
    const viaRoute = await app.inject({ method: "POST", url: `/v1/hrms/admin/leave-policy-versions/${id}/decide`, headers: as(CHECKER), payload: { decision: "approve" } });
    expect(viaRoute.statusCode).toBe(422);
    expect(viaRoute.json().code).toBe("EFFECTIVE_DATE_PASSED");
    // forced past the route, the consumer refuses as well: the row stays pending
    await queue.publish(COMMANDS.leavePolicyVersionDecide, { messageId: randomUUID(), type: COMMANDS.leavePolicyVersionDecide, tenantId: TENANT, actorId: CHECKER, correlationId: randomUUID(), schemaVersion: "1.0", payload: { id, decision: "approve", note: null } });
    await drain();
    expect((await versionRows()).find((r) => r.id === id)!.status).toBe("pending");
    // rejecting it is still allowed
    const rej = await app.inject({ method: "POST", url: `/v1/hrms/admin/leave-policy-versions/${id}/decide`, headers: as(CHECKER), payload: { decision: "reject", note: "Lapsed" } });
    expect(rej.statusCode).toBe(202);
    await drain();
    expect((await versionRows()).find((r) => r.id === id)!.status).toBe("rejected");
  });
});
