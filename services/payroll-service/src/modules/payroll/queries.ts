import { minorToRupees, minorToWireNumber } from "../../shared/money.js";
import { payComponentsEnabled } from "../pay-components/model.js";
import { cache } from "../../shared/infra.js";
import * as repo from "./repo.js";
import type { PayrollRunRow, PayrollSlipRow } from "./schema.js";
import type { SlipWithRun } from "./repo.js";
import { EMPLOYEE_VISIBLE_SLIP_STATUSES } from "../payslip-pdf/slip-gate.js";
import { db, scopedRead } from "../../shared/db.js";
import { arrearsReviewOf, zeroBasicSlipsOf, nonPositiveNetSlipsOf, tdsReviewOf, tdsReviewText, runActionDenial, stuckRunHours } from "./domain.js";
import { resolveArrearsReviewThresholdBps, resolveEpsUnrecordedPolicy } from "./consumer.js";
import { epsUnrecordedEmployeeIdsByRun } from "../statutory/repo.js";
import type { RunApprovalReview } from "./validators.js";
import { fetchEmployeeSummaries, fetchPayrollInput, fetchPayrollReadiness, HrmsUnavailableError } from "../../shared/hrms-client.js";

/**
 * payroll-critical fix: this used to map the DB's 'failed' status to
 * 'draft' -- collapsing "processing threw and the run is stuck broken" into
 * the exact same frontend value as "freshly created, nothing wrong yet".
 * StatusPill.tsx (apps/web) already has a distinct `failed: "bad"` style
 * ready to go; it just never received the string because this function
 * intercepted it first. 'failed' is now a real member of the return union
 * so a genuinely failed run is visually and semantically distinct from a
 * healthy draft everywhere this status flows (runs list, run detail).
 */
function mapRunStatus(status: string): "draft" | "processing" | "computed" | "completed" | "paid" | "failed" | "cancelled" {
  if (status === "disbursed") return "paid";
  if (status === "approved") return "completed";
  if (status === "processing") return "processing";
  // UAT L2-N3: computed = slips written, awaiting approval (the only state the
  // web offers Approve in); processing = the computation is still running.
  if (status === "computed") return "computed";
  if (status === "draft") return "draft";
  if (status === "failed") return "failed";
  if (status === "cancelled") return "cancelled";
  return "processing";
}

export async function getSlip(id: string, tenantId: string) {
  // The raw PayrollSlipRow (below) is a straight DB row: it has
  // netPayMinor (not netMinor), and no employeeName/department at all --
  // only employeeId/employeeNo. The frontend detail pages
  // (hr/payroll/slips/[id] and hr/payroll/salary-slips/[id]) read
  // employeeName/department and slip.netMinor, matching the *list*
  // endpoint's enriched/renamed shape (listSalarySlips, above) instead --
  // so a single slip rendered "Rs.NaN" for Net Pay and fell back to the raw
  // employeeId for identity. Apply the same hrms-client enrichment and the
  // same field rename here so a single slip and a listed slip agree.
  const row = await cache.getOrLoad<PayrollSlipRow>(
    cache.makeKey(tenantId, "payroll_slip", id),
    () => repo.findSlipById(id, tenantId)
  );
  if (!row) return null;
  const empMap = await fetchEmployeeSummaries(tenantId, [row.employeeId]);
  const emp = empMap.get(row.employeeId);

  // GAP-PAYROLL-SALARY-SLIPS-DETAIL-06 / GAP-PAYROLL-SLIPS-DETAIL-04: unlike
  // listSalarySlips (which joins the run for `month` via repo.listSlipsByTenant's
  // SlipWithRun), this single-slip path never fetched the run at all, so both
  // detail pages' payPeriod/"Paid on" rendered a field this endpoint never sent.
  // findRunById already exists (used by GET /v1/payroll/runs/:id) -- reuse it
  // rather than querying payrollRuns again here.
  const run = await repo.findRunById(row.runId, tenantId);

  // GAP-PAYROLL-SALARY-SLIPS-DETAIL-05: the frontend used to hold its own
  // "XXXX-XXXX-" + last4 mask, applied to a `slip.bankAccount` this endpoint
  // never actually populated (payroll_slips has no bank-account column; the
  // real number lives only in HRMS). Resolving it here and returning ONLY the
  // last 4 digits means the full number never reaches the web tier at all --
  // masking something client-side after sending it in full is not a real
  // control. Same fail-open contract as payslip-pdf/routes.ts's identical
  // fetchPayrollInput call: HRMS being unreachable must not fail the slip view,
  // it just means no bank tail this time.
  let bankAccountLast4: string | null = null;
  if (run?.month) {
    try {
      const input = await fetchPayrollInput(tenantId, run.month);
      const acct = input.employees.find((e) => e.id === row.employeeId)?.bankAccountNo;
      bankAccountLast4 = acct ? acct.slice(-4) : null;
    } catch (err) {
      if (!(err instanceof HrmsUnavailableError)) throw err;
    }
  }

  return {
    ...row,
    employeeName: emp?.fullName ?? row.employeeNo,
    department: emp?.departmentName ?? "—",
    payPeriod: run?.month ?? null,
    paidDate: run?.disbursedAt ? new Date(run.disbursedAt).toISOString() : null,
    bankAccountLast4,
    // Two frontend consumers of this one endpoint expect two different
    // naming conventions for the same minor-unit values -- hr/payroll/
    // salary-slips/[id]/page.tsx reads *Minor-suffixed names, while
    // hr/payroll/slips/[id]/page.tsx (via getSlipById -> SalarySlipSummary)
    // reads the unsuffixed names listSalarySlips already returns for the
    // list view. Provide both rather than picking one and leaving the
    // other page broken; the two frontend surfaces should eventually be
    // consolidated onto one shape (see PR notes).
    netMinor: minorToWireNumber(row.netPayMinor),
    net: minorToWireNumber(row.netPayMinor),
    // netPayMinor itself (the raw DB column name) stays in the spread above
    // purely because nothing downstream reads it by that name -- converted
    // here too so a stray unconverted bigint never rides along under it.
    netPayMinor: minorToWireNumber(row.netPayMinor),
    grossMinor: minorToWireNumber(row.grossMinor),
    gross: minorToWireNumber(row.grossMinor),
    basicMinor: minorToWireNumber(row.basicMinor),
    totalDeductionsMinor: minorToWireNumber(row.totalDeductionsMinor),
    deductions: minorToWireNumber(row.totalDeductionsMinor),
    // Pre-existing bug, found while adding this function's enrichment: these
    // seven columns are drizzle bigint-mode (real JS `bigint`s on `row`) and
    // were never converted like basicMinor/grossMinor/etc. above. Over HTTP
    // they did not 500: registerOpsRoutes (@civitasone/observability) adds a
    // preSerialization hook (jsonSafe) that stringifies every bigint, so the
    // route sent them as JSON STRINGS ("600000") -- which the web tier's
    // SalarySlipDetailSchema (z.number()) rejects, and which any caller doing
    // arithmetic would concatenate. A cache hit returns strings too (the
    // cache serializes bigint -> string), and any in-process caller that
    // JSON.stringify()s a cold-cache result throws outright. Converting here
    // makes the shape numeric on every path, like the fields above.
    pfEmployeeMinor: minorToWireNumber(row.pfEmployeeMinor),
    pfEmployerMinor: minorToWireNumber(row.pfEmployerMinor),
    gpfMinor: minorToWireNumber(row.gpfMinor),
    npsEmployeeMinor: minorToWireNumber(row.npsEmployeeMinor),
    npsEmployerMinor: minorToWireNumber(row.npsEmployerMinor),
    esiMinor: minorToWireNumber(row.esiMinor),
    tdsMinor: minorToWireNumber(row.tdsMinor),
  };
}

export async function getRun(id: string, tenantId: string): Promise<PayrollRunRow | null> {
  return repo.findRunById(id, tenantId);
}

/**
 * PERF-005: was Promise.all(rows.map(...)) calling listSlipsByRun per run —
 * classic N+1-via-Promise.all (concurrent, but still N round trips, and each
 * one fetched full slip rows just to read `.length`). Now: the run list plus
 * exactly one grouped aggregate query across all run ids, regardless of N.
 *
 * runs-list totals-vs-headcount fix: grossAmount/netAmount/deductions used
 * to read straight off the run's stored total_gross_minor/total_net_minor
 * columns — a denormalized aggregate written at specific lifecycle events
 * (run creation, approval) and never revalidated afterward, unlike
 * employeeCount above (already live via this same batched query, PERF-005).
 * If a run's slip rows are ever reduced relative to what was last stored,
 * the two drift apart: employeeCount correctly shows 0 while gross/net kept
 * showing the last-stored, now-stale figure — a run with no payslips could
 * display a plausible-looking non-zero total. All three money fields below
 * now come from the same live, batched slip aggregate as employeeCount, so
 * they can never disagree with the actual payslip count: zero slips is
 * always Rs.0, and a healthy run's total is always the true sum of its own
 * slip rows, not a possibly-stale column.
 */
/** Integer-paise run totals as strings (see listRuns). `deductions` is floored at 0 like the rupee field. */
export function minorTotals(grossMinor: bigint, netMinor: bigint) {
  const ded = grossMinor - netMinor;
  return {
    grossMinor: grossMinor.toString(),
    netMinor: netMinor.toString(),
    deductionsMinor: (ded > 0n ? ded : 0n).toString(),
  };
}

export async function listRuns(tenantId: string, limit: number, month?: string) {
  const rows = await repo.listRunsByTenant(tenantId, limit, month);
  const runIds = rows.map((r) => r.id);
  const aggByRun = await repo.aggregateSlipsByRunIds(runIds, tenantId);
  return rows.map((r) => {
    const agg = aggByRun.get(r.id) ?? { employeeCount: 0, grossMinor: 0n, netMinor: 0n };
    return {
      id: r.id,
      runDate: new Date(r.createdAt as unknown as string).toISOString().slice(0, 10),
      payPeriod: r.month,
      employeeCount: agg.employeeCount,
      grossAmount: minorToRupees(agg.grossMinor),
      netAmount: minorToRupees(agg.netMinor),
      deductions: Math.max(0, minorToRupees(agg.grossMinor - agg.netMinor)),
      // GAP-PAYROLL-DISBURSEMENT-08: the authoritative integer-paise totals
      // (strings, bigint-safe) next to the rupee numbers above, so money
      // screens can render with formatMoney instead of re-deriving paise
      // from a float. Additive: the rupee fields are unchanged.
      ...minorTotals(agg.grossMinor, agg.netMinor),
      status: mapRunStatus(r.status),
      // GAP-PAYROLL-HOME-03: payroll_runs.run_type (regular | supplementary |
      // arrears | pensioner). Supplementary / arrears / pensioner runs coexist
      // with the regular run of the same month and re-pay (or add) employees, so
      // a headcount summed over the list must be able to tell them apart.
      // Additive: nothing else on the row changes.
      runType: r.runType,
      // payroll-critical fix: surface why, for a failed run, alongside the
      // now-distinct 'failed' status above (migration 0046). null for every
      // other status and for a failed run that predates this column.
      failureReason: r.status === "failed" ? (r.lastError ?? null) : null,
    };
  });
}

/** A processing run idle past the stuck threshold; an unknown last-update time is never stuck. */
export function isStuckRun(status: string, updatedAt: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (status !== "processing" || updatedAt == null) return false;
  const at = updatedAt instanceof Date ? updatedAt : new Date(updatedAt);
  if (Number.isNaN(at.getTime())) return false;
  return runActionDenial("failStuck", status, { updatedAt: at, now, hours: stuckRunHours() }) === null;
}

/** Paise as a JSON number; beyond 2^53 the nearest double (the *Minor strings next to it stay exact and authoritative). */
function paiseNumber(v: bigint): number {
  try { return minorToWireNumber(v); } catch { return Number(v); }
}

export async function getRunDetail(id: string, tenantId: string) {
  const run = await getRun(id, tenantId);
  if (!run) return null;
  const runSlips = await repo.listSlipsByRun(id, tenantId);
  // runs-list totals-vs-headcount fix: sum the same runSlips rows
  // employeeCount already counts, instead of trusting run.totalGrossMinor/
  // totalNetMinor (a possibly-stale stored aggregate) — see the matching
  // listRuns fix above for why. No extra query: runSlips is already in hand.
  const grossMinor = runSlips.reduce((sum, s) => sum + s.grossMinor, 0n);
  const netMinor = runSlips.reduce((sum, s) => sum + s.netPayMinor, 0n);
  // FR 53: every pay-suspended employee this run touched -- paid subsistence
  // allowance, or withheld (no slip) and flagged for HR.
  const suspendedEmployees = await repo.listRunSuspensionsByRun(id, tenantId);
  // GAP-PAYROLL-DETAIL-05: per-slip pre-disbursement issue codes (no PAN /
  // account number), from hrms-service; empty when unavailable.
  const readiness = await fetchPayrollReadiness(tenantId);
  // SF-17b: the run's own slips are all we render, so resolve exactly those
  // employees' names (batched, tenant-scoped) instead of showing the employee
  // number in the name column. Falls back to the employee number on a miss.
  const empNames = await fetchEmployeeSummaries(tenantId, runSlips.map((s) => s.employeeId));
  return {
    id: run.id,
    runDate: new Date(run.createdAt as unknown as string).toISOString().slice(0, 10),
    payPeriod: run.month,
    employeeCount: runSlips.length,
    grossAmount: minorToRupees(grossMinor),
    netAmount: minorToRupees(netMinor),
    deductions: Math.max(0, minorToRupees(grossMinor - netMinor)),
    ...minorTotals(grossMinor, netMinor),
    status: mapRunStatus(run.status),
    // payroll-critical fix: see the matching field in listRuns above.
    failureReason: run.status === "failed" ? (run.lastError ?? null) : null,
    // GAP-PAYROLL-DETAIL-02: who made and who checked this run (user ids, no
    // names/PII), so the web tier can disable Approve for the maker and
    // Disburse for the approver with an explanation instead of letting them
    // click into a guaranteed 403. approvedBy is null until the run is approved.
    createdBy: run.createdBy,
    approvedBy: run.approvedBy ?? null,
    // PR #2454 delta review: true when a payroll admin may mark this run failed
    // as stuck (processing, no update for PAYROLL_STUCK_RUN_HOURS), so the web
    // offers that action only then. The fail-stuck route re-checks it.
    stuck: isStuckRun(run.status, run.updatedAt),
    // The rupee fields on each slip below (gross/deductions/net) are the legacy
    // wire shape (now paise, see below; the run-level grossAmount/netAmount/
    // deductions above remain rupees under their own distinct keys). The web tier no longer renders them: the run
    // detail table reads the integer-paise strings (grossMinor / deductionsMinor /
    // netMinor, GAP-PAYROLL-HOME-01) and formats them with formatMoney. They stay
    // on the wire, unchanged, for older clients.
    // NOT touched: listSalarySlips()/GET /v1/payroll/salary-slips below is a
    // different endpoint, consumed via formatMoney() (paise) by
    // SalarySlipsTable.tsx's DataTable.
    salarySlips: runSlips.map((s) => ({
      id: s.id,
      employeeId: s.employeeId,
      employeeName: empNames.get(s.employeeId)?.fullName ?? s.employeeNo,
      // UAT 100x fix: these keys are PAISE (minor units) -- the same unit /salary-slips and /slips/:id
      // return under the same names. They were rupees here only (a 100x trap for any consumer reusing a
      // slip model across endpoints). Run-level grossAmount/netAmount/deductions keep rupees (distinct keys).
      gross: paiseNumber(s.grossMinor),
      deductions: paiseNumber(s.totalDeductionsMinor),
      net: paiseNumber(s.netPayMinor),
      // GAP-PAYROLL-HOME-01: the authoritative integer-paise values (bigint
      // strings) next to the rupee numbers above, so the run-detail table
      // renders with formatMoney instead of re-deriving paise from a float.
      // Additive: the rupee fields are unchanged.
      grossMinor: s.grossMinor.toString(),
      deductionsMinor: s.totalDeductionsMinor.toString(),
      netMinor: s.netPayMinor.toString(),
      status: s.status,
      issues: readiness.get(s.employeeId) ?? [],
    })),
    suspendedEmployees,
    // UAT: a disbursed run is shown "paid", but a NACH-returned payment moves its slip back out of 'paid'.
    // paymentOutstandingCount = slips of the disbursed run still awaiting (or returned from) payment, so the
    // run is only fully paid when it reaches 0. Additive.
    paymentOutstandingCount: run.status === "disbursed" ? runSlips.filter((s) => s.status !== "paid" && s.status !== "exception" && s.status !== "excluded").length : 0,
    fullyPaid: run.status === "disbursed" && runSlips.every((s) => s.status === "paid" || s.status === "exception" || s.status === "excluded"),
  };
}

function formatPayPeriod(month: string): string {
  if (!month || month.length < 7) return month || "—";
  const [y, m] = month.split("-");
  const names = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const idx = parseInt(m ?? "0", 10) - 1;
  return (names[idx] ?? m) + " " + y;
}

type SlipListRow = Awaited<ReturnType<typeof repo.listSlipsByTenant>>[number];

function toSlipSummary(r: SlipListRow, empMap: Awaited<ReturnType<typeof fetchEmployeeSummaries>>) {
  return {
    id: r.id,
    employeeId: r.employeeId,
    employeeName: empMap.get(r.employeeId)?.fullName ?? r.employeeNo,
    department: empMap.get(r.employeeId)?.departmentName ?? "—",
    payPeriod: formatPayPeriod(r.month),
    gross: minorToWireNumber(r.grossMinor),
    deductions: minorToWireNumber(r.totalDeductionsMinor),
    net: minorToWireNumber(r.netPayMinor),
    status: (r.status === "paid" ? "paid" : r.status === "finalized" ? "finalized" : "draft") as "draft" | "finalized" | "paid",
  };
}

export async function listSalarySlips(tenantId: string, limit: number) {
  const rows = await repo.listSlipsByTenant(tenantId, limit);
  const empMap = await fetchEmployeeSummaries(tenantId, rows.map((r) => r.employeeId));
  return rows.map((r) => toSlipSummary(r, empMap));
}

/**
 * GAP-PAYROLL-SALARY-SLIPS-04: ONE employee's own slips (same summary shape as
 * the list). `employeeId` must come from the token's verified HRMS identity.
 * Only final slips (paid / approved) are returned -- an employee must never see
 * the net pay of a computed, held or exception run. No HRMS roster fetch: the
 * list is the caller's own, so the name falls back to the slip's employee
 * number and the department is "—" (the page shows neither).
 */
export async function listMySlips(tenantId: string, employeeId: string, limit: number, offset: number) {
  const rows = await repo.listSlipsByTenant(tenantId, limit, { employeeId, offset, statuses: EMPLOYEE_VISIBLE_SLIP_STATUSES });
  const none = new Map() as Awaited<ReturnType<typeof fetchEmployeeSummaries>>;
  return rows.map((r) => ({
    ...toSlipSummary(r, none),
    // approved = run approved, money not yet disbursed: show as finalized, not draft.
    status: (r.status === "paid" ? "paid" : "finalized") as "finalized" | "paid",
  }));
}

export async function listStructures(tenantId: string, limit: number) {
  const rows = await repo.listStructuresByTenant(tenantId, limit);
  return rows.map((s) => ({ id: s.id, name: s.name, isDefault: s.isDefault, status: s.status }));
}

export async function listComponents(tenantId: string, limit: number) {
  const rows = await repo.listComponentsByTenant(tenantId, limit);
  return rows.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    componentType: c.componentType,
    isTaxable: c.isTaxable,
    structureId: c.structureId,
    // GAP-PAYROLL-STRUCTURES-03: the component's CONFIGURED calculation rule,
    // so the web tooltip shows what is actually configured instead of a
    // hard-coded rate. null = no rule configured. fixedMinor is a digit string.
    formula: c.formula ?? null,
    pctOfBasic: c.pctOfBasic ?? null,
    fixedMinor: c.fixedMinor != null ? c.fixedMinor.toString() : null,
    // Section 8 G2: the CTC-ready fields are added only when the flag is on, so the response is
    // byte-identical to today with it off.
    ...(payComponentsEnabled() ? {
      isActive: c.isActive, calc: c.calc ?? null, pctOfCtcBps: c.pctOfCtcBps ?? null,
      employerCostClass: c.employerCostClass ?? null, costPlacement: c.costPlacement,
      countsForPfWage: c.countsForPfWage, countsForEsiWage: c.countsForEsiWage, countsForGratuity: c.countsForGratuity,
      lopApplicable: c.lopApplicable, payslipOrder: c.payslipOrder ?? null,
    } : {}),
  }));
}

/**
 * T-STAT review SF4 / SF5: what approving a run needs reviewed -- the Rs 0-basic
 * slips (fix HRMS basic, or exclude each explicitly) and the arrears the run
 * pays (total, per employee, and those above the review threshold, which need
 * an acknowledgement). Read through scopedRead (FORCE RLS).
 */
export async function getRunApprovalReview(runId: string, tenantId: string): Promise<RunApprovalReview> {
  const slips = await repo.listSlipsByRun(runId, tenantId);
  const thresholdBps = await scopedRead((tx) => resolveArrearsReviewThresholdBps(tx as unknown as typeof db, tenantId));
  const review = arrearsReviewOf(slips, thresholdBps);
  const epsPolicy = await scopedRead((tx) => resolveEpsUnrecordedPolicy(tx as unknown as typeof db, tenantId));
  const noOf = new Map(slips.map((sl) => [sl.employeeId, sl.employeeNo]));
  const epsIds = await epsUnrecordedEmployeeIdsByRun(runId, tenantId);
  return {
    runId,
    epsUnrecorded: { policy: epsPolicy, employees: epsIds.map((id) => ({ employeeId: id, employeeNo: noOf.get(id) ?? id })) },
    zeroBasic: zeroBasicSlipsOf(slips).filter((sl) => sl.status !== "excluded").map((sl) => ({ employeeId: sl.employeeId, employeeNo: sl.employeeNo })),
    arrears: {
      totalMinor: review.totalArrearsMinor.toString(),
      thresholdBps,
      employees: review.employees.map((e) => ({
        employeeId: e.employeeId, employeeNo: e.employeeNo, arrearsMinor: e.arrearsMinor.toString(),
        regularGrossMinor: e.regularGrossMinor.toString(), requiresReview: e.requiresReview,
      })),
    },
    nonPositiveNet: nonPositiveNetSlipsOf(slips).map((sl) => ({
      employeeId: sl.employeeId, employeeNo: sl.employeeNo, grossMinor: sl.grossMinor.toString(),
      totalDeductionsMinor: sl.totalDeductionsMinor.toString(), netPayMinor: sl.netPayMinor.toString(), tdsMinor: sl.tdsMinor.toString(),
    })),
    tds: tdsReviewOf(slips).map((i) => ({
      employeeId: i.employeeId, employeeNo: i.employeeNo, kind: i.kind, amountMinor: i.amountMinor.toString(),
      presumedMonths: i.presumedMonths, finalMonth: i.finalMonth, requiresAck: i.requiresAck, message: tdsReviewText(i),
    })),
  };
}
