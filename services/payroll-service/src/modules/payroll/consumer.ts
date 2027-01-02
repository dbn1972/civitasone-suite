import { minorToWireNumber } from "../../shared/money.js";
import { recordRunCostLinesTx as recordRunProjectCostLinesTx } from "../project-costing/service.js";
import { lockDaRates } from "../da-rates/rules.js";
import { exceedsCap, lockCostingGroup, otherActiveSplitHundredths } from "../costing-rules/split-cap.js";
import type { Queue } from "@civitasone/queue";
import { resolveVerificationPlan, verifiedDeductionFigures, NO_VERIFIED } from "../tax/verified-inputs.js";
import { NonRetryableError } from "@civitasone/queue";
import { pino } from "pino";
import { randomUUID } from "node:crypto";
import { NOTIFICATION_SEND, buildNotificationPayload } from "@civitasone/events";
import { db, scopedRead } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { payrollPensioners } from "./schema.js";
import * as repo from "./repo.js";
import * as loansRepo from "../loans/repo.js";
import { collectDueRecoveries, applyRecoveries } from "../advances/recovery.js";
import type { Ex as AdvanceEx } from "../advances/repo.js";
import * as lopRepo from "../integration/lop-repo.js";
import { lopDeductionMinor, proratedPayMinor } from "../integration/lop-math.js";
import { servicePeriodInMonth, structureEarningsMinor } from "./service-period.js";
import * as statutoryRepo from "../statutory/repo.js";
import { sql } from "drizzle-orm";
import { computeSlip, computePension, assertRunStatusTransition, runActionDenial, runAcceptsComputation, stuckRunHours, DomainError, govtHraMinor, deputationAllowanceMinor, roundRupee, isPayrollEligible, resolveStatutoryConfig, DEFAULT_STATUTORY_CONFIG, unexcludedZeroBasicSlips, slipsCarryArrears, unrecordedFyMonthList, pensionAnnualGrossEstimateMinor, arrearsReviewOf, unacknowledgedArrears, invalidZeroBasicExclusions, arrearsReviewMessage, ARREARS_REVIEW_REQUIRED, INVALID_ZERO_BASIC_EXCLUSION, DEFAULT_ARREARS_REVIEW_THRESHOLD_BPS, s192MonthlyTds, offCycleTdsMinor, tdsCapForMonthMinor, effectiveDeductionShareBps, presumptionBoundaryMonth, splitUnrecordedMonths, nextMonthOf, tdsReviewOf, unacknowledgedTds, unacknowledgedTdsCode, unacknowledgedTdsMessage, type TdsAcknowledgement, nonPositiveNetSlipsOf, unacknowledgedNonPositiveNet, nonPositiveNetMessage, NET_PAY_NON_POSITIVE, type NetPayAcknowledgement, DEFAULT_MAX_DEDUCTION_SHARE_BPS, type ArrearsAcknowledgement, zeroBasicSlipsOf, zeroBasicSlipsMessage, ZERO_BASIC_SLIPS, type ZeroBasicExclusion, type PensionScheme, type CityClass, type RawComponent, type SlipResult, type EarningsOverride, type StatutoryConfig, type StatutoryConfigRow, type SlipPayProfile, epfEmployerCharges, upsPoolShareMinor, epsEligibility, EPS_WAGE_CEILING_MINOR, EPS_ELIGIBILITY_UNRECORDED, type EpsMembershipFacts, type EpsUnrecordedPolicy } from "./domain.js";
import { runApprovedPayload, runDisbursedPayload, istDateOf } from "./run-approved-payload.js";
import { resolveLedgerMode } from "../ledger-export/mode.js";
import { accrualJournalLines, settlementJournalLines, voucherNo as journalVoucherNo, payMonthEndDate, type JournalLine } from "../ledger-export/journal.js";
import { storeJournalTx } from "../ledger-export/repo.js";
import { tenantHasModule } from "../../shared/tenant-modules.js";
import { loadAllowanceRuleRows, resolveAllowanceRules, type AllowanceRuleRow } from "../pay-profiles/allowance-rules.js";
import { planEmployeePay } from "../pay-profiles/plan.js";
import { resolveTenantPensionDefault } from "../pay-profiles/tenant-pension-default.js";
import { ctcProfileEnabled, prorateExpansion } from "../ctc/model.js";
import { buildCtcPlanContext, ctcEarningsOverride, ctcPaidSnapshot } from "../ctc/runtime.js";
import { annualTaxFromTaxableMinor, stdDeduction, type Regime } from "../tax/engine.js";
import { fetchPayrollInput } from "../../shared/hrms-client.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { clearRunRegister, rebuildRunRegister, resolveRegisterDepartments } from "./register.js";
import { unwindRunComputationTx, type RunUnwind } from "./run-unwind.js";
import { computeSubsistenceEarnings, resolveProfiledSuspension, mergeSubsistenceSettings, DEFAULT_SUBSISTENCE_CONFIG, type SubsistenceEarnings } from "./subsistence.js";
import { recordRunSuspension, resolveSubsistenceConfig } from "./subsistence-repo.js";
import { registerFin03Consumers } from "./fin03-consumer.js";
import { registerPtVersionConsumers } from "./pt-versions-consumer.js";
import { registerStatutorySeamsConsumers } from "./statutory-seams-consumer.js";
import { slabsInForce, ptYtdMinors } from "./pt-versions-repo.js";
import { pfWageBasisFor, lwfDueForMonth, esiContinuesInPeriod, esiContributionPeriodStart, type PfWageBasis } from "./statutory-seams.js";
import { resolveSeamFlags, pfWageBasisRowsByEmployee, lwfRulesByState, lwfAlreadyAppliedEmployees, esiCoveredMonthsByEmployee, insertLwfLedger } from "./statutory-seams-repo.js";
import { computePtMonthMinor, periodEndOf, ptGenderUnresolved, todayIst, type PtSlab } from "./pt-versions-domain.js";
import { registerPayGroupConsumers } from "./pay-group-consumer.js";
import { claimRunEmployees, findDoubleRunEmployees, resolveMonthMembers } from "./pay-group-repo.js";
import { receiptRuleViolation } from "./fin03-domain.js";
import { evaluateReceiptRule, describeReceiptRule } from "@civitasone/types";
import { loadReceiptPolicyTx, loadStampedPolicyTx, currentPolicyVersionTx } from "../reimbursement-receipt-policy/repo.js";
import { MAKER_CHECKER_MESSAGES, MAKER_CHECKER_VIOLATION, runMakerCheckerDenial } from "./run-maker-checker.js";
import { DUPLICATE_RUN_NO, duplicateRunNoMessage, isRunNoUniqueViolation } from "./run-no.js";
import { ptOfSlips, splitEmployeeDeductions } from "./run-deductions.js";

/** DOM-008: sentinel tenant_id for the platform-default statutory config row (see migration 0038). */
const PLATFORM_TENANT_ID = "00000000-0000-0000-0000-000000000000";

/**
 * DOM-008: effective-dated PF/ESI/Chapter-VI-A statutory config for a run.
 * Reads every candidate row (the tenant's own overrides + the platform
 * default, both filtered to effective_from on/before the run month) in one
 * query — RLS's additive platform_default_read_policy (migration 0038) makes
 * the sentinel rows visible alongside the tenant's own. Resolution itself is
 * the pure resolveStatutoryConfig() in domain.ts. Queried once per run (not
 * per employee) since tenantId/month are constant across a run's employees.
 *
 * DOM-034 (migration 0041): sec80ccd1b_cap_minor added alongside its
 * sec80c_cap_minor/sec80d_cap_minor siblings — same Chapter VI-A cap class,
 * same effective-dated resolution, zero new query.
 */
export async function resolveRunStatutoryConfig(tx: typeof db, tenantId: string, month: string): Promise<StatutoryConfig> {
  const rows = (await tx.execute(sql`
    SELECT tenant_id, effective_from::text AS effective_from,
           pf_rate_pct, pf_wage_cap_minor, eps_rate_bps, eps_cap_minor,
           esi_wage_cap_minor, esi_employee_rate_bps, esi_employer_rate_bps,
           sec80c_cap_minor, sec80d_cap_minor, sec80ccd1b_cap_minor,
           edli_rate_bps, edli_wage_cap_minor, epf_admin_rate_bps, epf_admin_min_minor
    FROM statutory.statutory_config
    WHERE tenant_id IN (${tenantId}::uuid, ${PLATFORM_TENANT_ID}::uuid)
      AND effective_from <= ${month + "-01"}::date
  `)) as unknown as Array<{
    tenant_id: string; effective_from: string;
    pf_rate_pct: number | string; pf_wage_cap_minor: number | string;
    eps_rate_bps: number | string; eps_cap_minor: number | string;
    esi_wage_cap_minor: number | string; esi_employee_rate_bps: number | string; esi_employer_rate_bps: number | string;
    sec80c_cap_minor: number | string; sec80d_cap_minor: number | string; sec80ccd1b_cap_minor: number | string;
    edli_rate_bps: number | string; edli_wage_cap_minor: number | string;
    epf_admin_rate_bps: number | string; epf_admin_min_minor: number | string;
  }>;
  const mapped: StatutoryConfigRow[] = rows.map((r) => ({
    tenantId: r.tenant_id === PLATFORM_TENANT_ID ? null : r.tenant_id,
    effectiveFrom: r.effective_from,
    pfRatePct: BigInt(r.pf_rate_pct), pfWageCapMinor: BigInt(r.pf_wage_cap_minor),
    epsRateBps: BigInt(r.eps_rate_bps), epsCapMinor: BigInt(r.eps_cap_minor),
    esiWageCapMinor: BigInt(r.esi_wage_cap_minor),
    esiEmployeeRateBps: BigInt(r.esi_employee_rate_bps), esiEmployerRateBps: BigInt(r.esi_employer_rate_bps),
    sec80cCapMinor: BigInt(r.sec80c_cap_minor), sec80dCapMinor: BigInt(r.sec80d_cap_minor),
    sec80ccd1bCapMinor: BigInt(r.sec80ccd1b_cap_minor),
    edliRateBps: BigInt(r.edli_rate_bps), edliWageCapMinor: BigInt(r.edli_wage_cap_minor),
    epfAdminRateBps: BigInt(r.epf_admin_rate_bps), epfAdminMinMinor: BigInt(r.epf_admin_min_minor),
  }));
  return resolveStatutoryConfig(mapped, tenantId, month);
}

/**
 * Resolve the DA rate (basis points) effective on/before the given month.
 *
 * bug-fix (silent-DA-gap, gross-pay omission): `payroll.dearness_allowance_rates`
 * has FORCE ROW LEVEL SECURITY (migration 0036_rls_completeness.sql). A query
 * issued on the bare module-level `db` runs with no `app.tenant_id` GUC set,
 * so the fail-closed RLS policy returns ZERO rows regardless of what is
 * actually configured for the tenant (see shared/db.ts's `scopedRead` doc
 * comment) — this silently resolved a REAL, configured DA rate to 0n, which
 * made computeSlip() (domain.ts) skip the DA earning line entirely (it only
 * adds one `if (daMinor > 0n)`) and, via hraSlabPct()'s own daRateBps
 * threshold, also silently pinned HRA to the lowest city-class slab. This
 * previously read "pass the module-level `db` for a pre-transaction call" —
 * that convention predates (or was never reconciled with) RLS being
 * force-enabled on this table, and is exactly backwards: a pre-transaction
 * call MUST use `scopedRead((tx) => resolveDaRateBps(tx, ...))` (opens its
 * own short-lived tenant-scoped transaction, setting the GUC) so RLS can
 * actually see the tenant's rows. Only when already inside an open, correctly
 * tenant-scoped `db.transaction()` should the caller's own `tx` be passed
 * directly (e.g. generateRetroArrears's per-period call below) — a bare
 * db.execute() nested inside an already-open outer transaction would instead
 * risk checking out a second pool connection (the original, still-valid
 * concern behind the old comment) and possibly deadlock.
 *
 * HIGH (payroll-calc audit): this is now also called PER HISTORICAL PERIOD
 * from inside generateRetroArrears's loop, not just once for the run month —
 * see that function's own comment for why.
 */
export async function resolveDaRateBps(tx: typeof db, tenantId: string, month: string): Promise<bigint> {
  const rows = (await tx.execute(sql`
    SELECT rate_bps FROM payroll.dearness_allowance_rates
    WHERE tenant_id = ${tenantId}::uuid AND effective_from <= ${month + "-01"}::date
    ORDER BY effective_from DESC LIMIT 1
  `)) as unknown as Array<{ rate_bps: number | string }>;
  // bug-fix (silent-DA-gap): a tenant/period with NO row at all here is a
  // configuration gap, not a legitimate zero rate -- a deliberate "no DA this
  // period" decision should still be recorded as an explicit rate_bps=0 row
  // (which returns exactly as before, no error). Silently defaulting to 0n
  // for "no row" was indistinguishable from that deliberate case: domain.ts's
  // computeSlip only adds a DA line item `if (daMinor > 0n)`, so a
  // missing-config tenant/period produced a payslip with NO DA line at all --
  // identical to "DA legitimately doesn't apply," with no error or warning
  // anywhere a payroll officer could see before disbursing pay. Fail loudly
  // instead: every caller of this function (processPayrollRun,
  // processPensionRun's DR resolution, generateRetroArrears's per-period
  // loop below) runs inside the runCreate consumer's own try/catch, which
  // already marks the run 'failed' with the thrown message in last_error --
  // the same mechanism every other run-processing failure already surfaces
  // through, so this needs no new status value or schema change.
  if (rows.length === 0) {
    throw new NonRetryableError(`DA_RATE_NOT_CONFIGURED: no Dearness Allowance rate configured for tenant ${tenantId} covering ${month}; add a payroll.dearness_allowance_rates row (rate_bps=0 if DA genuinely does not apply) before running payroll for this period`);
  }
  return BigInt(rows[0]!.rate_bps);
}

/**
 * Professional Tax slabs in force on `asOf` (YYYY-MM-DD; default today) for the
 * tenant + state (H14 fix). GAP-PAYROLL-STATUTORY-PT-04: slabs are effective-
 * dated VERSIONS -- the version of each state with the latest effective_from on
 * or before `asOf` is the one returned; the run engine passes the run's period
 * end. Reads through the caller-supplied tx (the outer transaction tx inside a
 * run, scopedRead outside), never the pooled db: a bare db.execute() from
 * inside an open transaction checks out a SEPARATE pool connection (the
 * nested-tx deadlock class) and is RLS-blind.
 * H14 FIX: filtered by the employee's state_code; without a state the tenant's
 * in-force slabs of every state are returned (the old tenant-level fallback),
 * ordered by slab start.
 */
export async function resolvePtSlabs(tx: typeof db, tenantId: string, stateCode?: string, asOf: string = todayIst()): Promise<PtSlab[]> {
  const byState = await slabsInForce(tx, tenantId, asOf, stateCode ? [stateCode] : undefined);
  return [...byState.values()].flat().sort((x, y) => (x.from < y.from ? -1 : x.from > y.from ? 1 : 0));
}

/**
 * PERF-021 (Site A): batched sibling of resolvePtSlabs's per-employee,
 * state_code-keyed call inside processPayrollRun's loop. PT slabs are
 * tenant+state reference config (payroll.payroll_professional_tax), not
 * written anywhere in the run's transaction, and the set of DISTINCT state
 * codes among a run's employees is tiny (India has 28 states + 8 UTs) even
 * when the employee count is large -- so one query keyed on every distinct
 * state code the run actually needs replaces one query per employee. The
 * version in force on `asOf` (the run's period end) is used for each state.
 *
 * A state code with no slab version in force is simply absent from the
 * returned Map; callers must default a miss to `[]` (NOT the tenant-level
 * fallback), exactly matching resolvePtSlabs(tx, tenantId, stateCode)'s own
 * "no rows for this exact state" behaviour.
 */
export async function resolvePtSlabsByStatesTx(tx: typeof db, tenantId: string, stateCodes: string[], asOf: string = todayIst()): Promise<Map<string, PtSlab[]>> {
  return slabsInForce(tx, tenantId, asOf, stateCodes);
}

export type Declaration = {
  regime: "old" | "new"; rentPaidAnnualMinor: bigint; ded80cMinor: bigint; ded80dMinor: bigint; otherDedMinor: bigint;
  prevEmployerSalaryMinor: bigint; prevEmployerTdsMinor: bigint; otherSourcesIncomeMinor: bigint; perquisitesMinor: bigint;
};

/**
 * PERF-021 (Site A): batched fetch of every run employee's submitted tax
 * declaration for the FY (drives old-regime TDS exemptions), replacing what
 * was previously a per-employee query inside processPayrollRun's loop. Tax
 * declarations are employee-submitted reference data
 * (payroll.payroll_tax_declarations), not written anywhere in the run's
 * transaction, so fetching every run employee's latest-for-the-FY
 * declaration once, up front, is safe. Reads through the caller's tx
 * (tenantTransaction re-audit: a bare db.execute()/scopedRead() from inside
 * an already-open outer db.transaction() checks out a SEPARATE pool
 * connection -- the same deadlock class as a nested db.transaction() --
 * see salary-revision-tenanttransaction-nested-tx-deadlock.test.ts).
 *
 * `DISTINCT ON (employee_id) ... ORDER BY employee_id, created_at DESC`
 * picks the latest declaration per employee (payroll_tax_declarations has
 * UNIQUE(tenant_id, employee_id, fy), so in practice at most one row exists
 * per employee+FY; DISTINCT ON still makes this correct if that ever
 * changes). An employee with no declaration row for the FY is simply absent
 * from the returned Map; callers must default a miss to `null`.
 */
export async function resolveDeclarationsTx(tx: typeof db, tenantId: string, employeeIds: string[], fy: string, asOf?: string): Promise<Map<string, Declaration>> {
  const result = new Map<string, Declaration>();
  if (employeeIds.length === 0) return result;
  const rows = (await tx.execute(sql`
    SELECT DISTINCT ON (employee_id) employee_id, regime, section_80c, section_80d, other_deductions,
           COALESCE(rent_paid_minor, 0) AS rent_paid_minor,
           COALESCE(prev_employer_salary_minor, 0) AS prev_employer_salary_minor,
           COALESCE(prev_employer_tds_minor, 0)    AS prev_employer_tds_minor,
           COALESCE(other_sources_income_minor, 0) AS other_sources_income_minor,
           COALESCE(perquisites_minor, 0)          AS perquisites_minor
    FROM payroll.payroll_tax_declarations
    WHERE tenant_id = ${tenantId}::uuid AND employee_id = ANY(${sql`ARRAY[${sql.join(employeeIds.map((id) => sql`${id}::uuid`), sql`, `)}]`}) AND fy = ${fy}
    ORDER BY employee_id, created_at DESC
  `)) as unknown as Array<{ employee_id: string; regime: string; section_80c: string | number; section_80d: string | number; other_deductions: string | number; rent_paid_minor: string | number; prev_employer_salary_minor: string | number; prev_employer_tds_minor: string | number; other_sources_income_minor: string | number; perquisites_minor: string | number }>;
  for (const d of rows) {
    result.set(d.employee_id, {
      regime: d.regime === "old" ? "old" : "new",
      rentPaidAnnualMinor: BigInt(d.rent_paid_minor),
      ded80cMinor: BigInt(d.section_80c),
      ded80dMinor: BigInt(d.section_80d),
      otherDedMinor: BigInt(d.other_deductions),
      prevEmployerSalaryMinor: BigInt(d.prev_employer_salary_minor),
      prevEmployerTdsMinor: BigInt(d.prev_employer_tds_minor),
      otherSourcesIncomeMinor: BigInt(d.other_sources_income_minor),
      perquisitesMinor: BigInt(d.perquisites_minor),
    });
  }
  // GAP-PAYROLL-TAX-DECLARATION-02: once the tenant's proof cutoff for the FY has
  // passed (as of `asOf`), proof-needing deductions use ONLY the verified amount.
  // Before the cutoff the declared figures above are returned untouched.
  if (asOf !== undefined) {
    const plan = await resolveVerificationPlan(tx, tenantId, fy, asOf, employeeIds);
    if (plan.apply) {
      for (const [id, d] of result) {
        const f = verifiedDeductionFigures(
          { section80c: d.ded80cMinor, section80d: d.ded80dMinor, otherDeductions: d.otherDedMinor, rentPaidMinor: d.rentPaidAnnualMinor, hraClaimed: 0n },
          plan.verified.get(id) ?? NO_VERIFIED,
        );
        result.set(id, { ...d, ded80cMinor: f.section80c, ded80dMinor: f.section80d, otherDedMinor: f.otherDeductions, rentPaidAnnualMinor: f.rentPaidMinor });
      }
    }
  }
  return result;
}

/**
 * PERF-021 (Site A): batched fetch of TDS already deducted this FY before
 * the run month, for every run employee (Sec 192 true-up), replacing what
 * was previously a per-employee query inside processPayrollRun's loop.
 * M3: only counts TDS whose source run is approved/disbursed -- a draft/
 * processing/failed (or out-of-order/abandoned) run must not corrupt the
 * YTD true-up. This joins to OTHER runs' TDS rows filtered to `status IN
 * ('approved','disbursed')` -- the CURRENT run being processed is always
 * 'processing' (or 'computed' on a resumed pass) for the entirety of its own
 * transaction (repo.updateRun at the very end sets 'computed', never
 * 'approved'/'disbursed'), so this
 * batched read is safe regardless of whether it runs before or after any
 * employee's own computeAndInsertSlip has inserted this run's own
 * (not-yet-approved) payroll_tds row. Reads through the caller's tx
 * (tenantTransaction re-audit: a bare db.execute()/scopedRead() from inside
 * an already-open outer db.transaction() checks out a SEPARATE pool
 * connection -- the same deadlock class as a nested db.transaction()).
 *
 * GROUP BY only returns a row for employee ids with a matching approved/
 * disbursed TDS row; an employee id with none is absent from the Map --
 * callers must default a miss to `0n` (COALESCE(SUM(...), 0)'s own value
 * for that same "no matching rows" case).
 */
export async function resolveTdsYtdMinorsTx(tx: typeof db, tenantId: string, employeeIds: string[], fyStart: number, beforeMonth: string): Promise<Map<string, bigint>> {
  const result = new Map<string, bigint>();
  if (employeeIds.length === 0) return result;
  const rows = (await tx.execute(sql`
    SELECT t.employee_id, COALESCE(SUM(t.tds_minor), 0)::text AS ytd
    FROM statutory.payroll_tds t
    JOIN payroll.payroll_runs r ON r.id = t.run_id
    WHERE t.tenant_id = ${tenantId}::uuid AND t.employee_id = ANY(${sql`ARRAY[${sql.join(employeeIds.map((id) => sql`${id}::uuid`), sql`, `)}]`})
      AND t.period >= ${`${fyStart}-04`} AND t.period < ${beforeMonth}
      AND r.status IN ('approved', 'disbursed')
      AND NOT EXISTS (SELECT 1 FROM payroll.payroll_slips xs WHERE xs.id = t.slip_id AND xs.status = 'excluded') -- delta review D-B1
    GROUP BY t.employee_id
  `)) as unknown as Array<{ employee_id: string; ytd: string | number }>;
  for (const r of rows) result.set(r.employee_id, BigInt(r.ytd));
  return result;
}

/**
 * T-STAT F02 (s.192): salary actually paid to each employee earlier in the
 * FY -- the gross of every slip of an APPROVED or DISBURSED run of months
 * from April of `fyStart` up to (excluding) `beforeMonth`, less the loss of
 * pay on those slips, and the number of distinct months paid. Supplementary
 * runs count (salary paid is salary paid); draft / processing / failed runs
 * do not, matching resolveTdsYtdMinorsTx above. Batched for the whole run
 * and read through the caller tx (tenant-scoped, FORCE RLS on both tables).
 * An employee with nothing paid is absent from the Map: callers default to
 * { grossMinor: 0n, months: 0 } (a mid-year joiner).
 */
export async function resolveFyPaidToDateTx(tx: typeof db, tenantId: string, employeeIds: string[], fyStart: number, beforeMonth: string): Promise<Map<string, { grossMinor: bigint; months: number; recordedMonths: string[] }>> {
  const result = new Map<string, { grossMinor: bigint; months: number; recordedMonths: string[] }>();
  if (employeeIds.length === 0) return result;
  const rows = (await tx.execute(sql`
    SELECT s.employee_id,
           (COALESCE(SUM(s.gross_minor), 0) - COALESCE(SUM(l.lop), 0))::bigint::text AS paid,
           -- review nit: a month counts as recorded only with a regular (or
           -- pensioner) slip; a supplementary-only month still has its
           -- regular pay estimated (its amount is in paid above).
           COALESCE(array_agg(DISTINCT r.month::text) FILTER (WHERE r.run_type IN ('regular', 'pensioner')), ARRAY[]::text[]) AS recorded
    FROM payroll.payroll_slips s
    JOIN payroll.payroll_runs r ON r.id = s.run_id AND r.tenant_id = s.tenant_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM((c->>'amountMinor')::numeric), 0) AS lop
      FROM jsonb_array_elements(COALESCE(s.components, '[]'::jsonb)) c
      WHERE c->>'code' = 'LOP' AND c->>'type' = 'deduction'
    ) l ON true
    WHERE s.tenant_id = ${tenantId}::uuid AND s.employee_id = ANY(${sql`ARRAY[${sql.join(employeeIds.map((id) => sql`${id}::uuid`), sql`, `)}]`})
      AND r.month >= ${`${fyStart}-04`} AND r.month < ${beforeMonth}
      AND r.status IN ('approved', 'disbursed')
      AND s.status <> 'excluded' -- delta review D-B1: an excluded slip was never paid
    GROUP BY s.employee_id
  `)) as unknown as Array<{ employee_id: string; paid: string | number; recorded: string[] }>;
  for (const r of rows) {
    const recordedMonths = [...(r.recorded ?? [])].sort();
    result.set(r.employee_id, { grossMinor: BigInt(r.paid), months: recordedMonths.length, recordedMonths });
  }
  return result;
}

/**
 * T-STAT review SF1: loss-of-pay days recorded in the local LOP ledger
 * (leave / attendance syncs) for the FY months before `beforeMonth`, per
 * employee and month -- used to keep in-service months that have no slip in
 * this system from being estimated at full pay. One batched, tenant-scoped
 * read (FORCE RLS). Months absent == no ledger entry (estimated at full pay;
 * EOL that HRMS never synced to the ledger cannot be seen here).
 */
export async function resolveUnrecordedLopDaysTx(tx: typeof db, tenantId: string, employeeIds: string[], fyStart: number, beforeMonth: string): Promise<Map<string, Map<string, number>>> {
  const result = new Map<string, Map<string, number>>();
  if (employeeIds.length === 0) return result;
  const rows = (await tx.execute(sql`
    SELECT employee_id::text AS employee_id, month::text AS month,
           COALESCE(SUM(COALESCE(lop_days_exact, lop_days::numeric)), 0)::float8 AS days
    FROM payroll.payroll_lop_ledger
    WHERE tenant_id = ${tenantId}::uuid AND employee_id = ANY(${idArray(employeeIds)})
      AND month >= ${`${fyStart}-04`} AND month < ${beforeMonth}
    GROUP BY employee_id, month
    ORDER BY employee_id, month
  `)) as unknown as Array<{ employee_id: string; month: string; days: number }>;
  for (const r of rows) {
    if (!(Number(r.days) > 0)) continue;
    const m = result.get(r.employee_id) ?? new Map<string, number>();
    m.set(r.month, Number(r.days));
    result.set(r.employee_id, m);
  }
  return result;
}

/**
 * T-STAT review SF4: arrears above this share (bps) of an employee regular
 * monthly gross need an explicit acknowledgement on approval
 * (payroll_settings.arrears_review_threshold_bps, migration 0160; default one
 * month). Reads through the caller tx / scopedRead (FORCE RLS).
 */
/** Delta review: the tenant's policy for unrecorded EPS eligibility (default advisory). */
export async function resolveEpsUnrecordedPolicy(tx: typeof db, tenantId: string): Promise<EpsUnrecordedPolicy> {
  const rows = (await tx.execute(sql`
    SELECT eps_unrecorded_policy FROM payroll.payroll_settings WHERE tenant_id = ${tenantId}::uuid LIMIT 1
  `)) as unknown as Array<{ eps_unrecorded_policy: string | null }>;
  return rows[0]?.eps_unrecorded_policy === "block" ? "block" : "advisory";
}

export async function resolveArrearsReviewThresholdBps(tx: typeof db, tenantId: string): Promise<number> {
  const rows = (await tx.execute(sql`
    SELECT arrears_review_threshold_bps FROM payroll.payroll_settings WHERE tenant_id = ${tenantId}::uuid LIMIT 1
  `)) as unknown as Array<{ arrears_review_threshold_bps: number | string | null }>;
  const v = rows[0]?.arrears_review_threshold_bps;
  return v != null ? Number(v) : DEFAULT_ARREARS_REVIEW_THRESHOLD_BPS;
}

/**
 * P3: configurable protected-net floor (paise) for the tenant; 0 if unset.
 *
 * FORCE-RLS fix: this used to run as a bare `db.execute()` outside any
 * `db.transaction()`/`scopedRead()`, so under the NOBYPASSRLS `payroll_svc`
 * role no `app.tenant_id` GUC was ever set and the fail-closed RLS policy on
 * payroll.payroll_settings silently returned zero rows even for a tenant
 * that had genuinely configured a floor -- resolving to 0 every time,
 * indistinguishable from "no floor configured". Same shape and same fix as
 * resolveDaRateBps above: take `tx` and let the caller supply it via
 * scopedRead, so the wrapper sets the GUC before this reads.
 */
/**
 * UAT T-PERIOD D-02b / PR #2459 review (migration 0165): the tenant deduction
 * ceiling (bps of wages earned; default 50%, Code on Wages 2019 s.18(2)),
 * whether it applies at all (deduction_cap_applies, default true), and the
 * payroll go-live date (TDS presumption boundary; NULL = first slip only).
 */
export async function resolvePayrollTdsSettings(tx: typeof db, tenantId: string): Promise<{ maxDeductionShareBps: number; deductionCapApplies: boolean; goLiveDate: string | null }> {
  const rows = (await tx.execute(sql`
    SELECT max_deduction_share_bps, deduction_cap_applies, payroll_go_live_date::text AS go_live
      FROM payroll.payroll_settings WHERE tenant_id = ${tenantId}::uuid LIMIT 1
  `)) as unknown as Array<{ max_deduction_share_bps: number | string | null; deduction_cap_applies: boolean | null; go_live: string | null }>;
  const r = rows[0];
  return {
    maxDeductionShareBps: r?.max_deduction_share_bps != null ? Number(r.max_deduction_share_bps) : DEFAULT_MAX_DEDUCTION_SHARE_BPS,
    deductionCapApplies: r?.deduction_cap_applies !== false,
    goLiveDate: r?.go_live ?? null,
  };
}

/** The ceiling the run applies (10000 = none, when the tenant disapplies the wage-law cap). */
export async function resolveMaxDeductionShareBps(tx: typeof db, tenantId: string): Promise<number> {
  return effectiveDeductionShareBps(await resolvePayrollTdsSettings(tx, tenantId));
}

/** PR #2459 review B1: the month of each employee first approved / disbursed regular slip in this system (any FY). */
export async function resolveFirstSlipMonthsTx(tx: typeof db, tenantId: string, employeeIds: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (employeeIds.length === 0) return result;
  const rows = (await tx.execute(sql`
    SELECT s.employee_id::text AS employee_id, MIN(r.month)::text AS first_month
    FROM payroll.payroll_slips s
    JOIN payroll.payroll_runs r ON r.id = s.run_id AND r.tenant_id = s.tenant_id
    WHERE s.tenant_id = ${tenantId}::uuid AND s.employee_id = ANY(${sql`ARRAY[${sql.join(employeeIds.map((id) => sql`${id}::uuid`), sql`, `)}]`})
      AND r.status IN (${"approved"}, ${"disbursed"}) AND r.run_type IN (${"regular"}, ${"pensioner"}) AND s.status <> ${"excluded"}
    GROUP BY s.employee_id
  `)) as unknown as Array<{ employee_id: string; first_month: string }>;
  for (const r of rows) result.set(r.employee_id, r.first_month);
  return result;
}

export interface OpeningYtdPart { salaryMinor: bigint; tdsMinor: bigint; months: number }

/** PR #2459 review B1: the APPROVED opening YTD of the FY per employee (authoritative). */
export async function resolveOpeningYtdTx(tx: typeof db, tenantId: string, employeeIds: string[], fy: string): Promise<Map<string, { preGoLive?: OpeningYtdPart; priorEmployer?: OpeningYtdPart }>> {
  const result = new Map<string, { preGoLive?: OpeningYtdPart; priorEmployer?: OpeningYtdPart }>();
  if (employeeIds.length === 0) return result;
  const rows = (await tx.execute(sql`
    SELECT employee_id::text AS employee_id, source, months, salary_minor::text AS salary, tds_minor::text AS tds
    FROM payroll.payroll_opening_ytd
    WHERE tenant_id = ${tenantId}::uuid AND fy = ${fy} AND status = ${"approved"}
      AND employee_id = ANY(${sql`ARRAY[${sql.join(employeeIds.map((id) => sql`${id}::uuid`), sql`, `)}]`})
  `)) as unknown as Array<{ employee_id: string; source: string; months: number; salary: string; tds: string }>;
  for (const r of rows) {
    const entry = result.get(r.employee_id) ?? {};
    const part = { salaryMinor: BigInt(r.salary), tdsMinor: BigInt(r.tds), months: Number(r.months) };
    // Delta review SF2: several previous employers in an FY are summed (Form 12B each).
    if (r.source === "pre_go_live") entry.preGoLive = part;
    else entry.priorEmployer = entry.priorEmployer
      ? { salaryMinor: entry.priorEmployer.salaryMinor + part.salaryMinor, tdsMinor: entry.priorEmployer.tdsMinor + part.tdsMinor, months: 0 }
      : part;
    result.set(r.employee_id, entry);
  }
  return result;
}

export async function resolveProtectedNetFloorMinor(tx: typeof db, tenantId: string): Promise<bigint> {
  const rows = (await tx.execute(sql`
    SELECT protected_net_floor_minor FROM payroll.payroll_settings
    WHERE tenant_id = ${tenantId}::uuid LIMIT 1
  `)) as unknown as Array<{ protected_net_floor_minor: string | number }>;
  const v = rows[0]?.protected_net_floor_minor;
  return v != null ? BigInt(v) : 0n;
}

/**
 * P2: latest salary revision effective on/before the run month, if any.
 * Drives the Basic the run pays (HRMS basic is the fallback when none exists).
 */
export async function resolveLatestRevision(tx: typeof db, tenantId: string, employeeId: string, month: string): Promise<{ newBasicMinor: bigint; effectiveDate: string } | null> {
  // tenantTransaction re-audit: reads through the caller's outer tx,
  // see resolvePtSlabs comment above.
  const rows = (await tx.execute(sql`
    SELECT new_basic_minor, effective_date::text AS effective_date
    FROM payroll.payroll_salary_revisions
    WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid
      AND status = 'approved'
      AND effective_date <= ${month + "-01"}::date
    ORDER BY effective_date DESC, created_at DESC LIMIT 1
  `)) as unknown as Array<{ new_basic_minor: string | number; effective_date: string }>;
  const r = rows[0];
  if (!r) return null;
  return { newBasicMinor: BigInt(r.new_basic_minor), effectiveDate: r.effective_date };
}

/**
 * PERF-021 (Site A): batched sibling of resolveLatestRevision for
 * processPayrollRun's per-employee loop. Salary revisions are HR-entered
 * reference data (payroll.payroll_salary_revisions) -- nothing in the run's
 * own transaction writes this table (generateRetroArrears, which runs
 * per-employee inside the same loop, writes payroll.payroll_arrears, a
 * different table, and is left as its own per-employee read+write in this
 * fix -- see PR description), so fetching every run employee's latest
 * on-or-before-run-month revision once, up front, is safe. Reads through
 * the caller's tx (see salary-revision-tenanttransaction-nested-tx-deadlock
 * .test.ts for why a bare db.execute()/scopedRead() here would deadlock).
 *
 * `DISTINCT ON (employee_id) ... ORDER BY employee_id, effective_date DESC,
 * created_at DESC` picks exactly the same row per employee that
 * resolveLatestRevision's own `ORDER BY effective_date DESC, created_at DESC
 * LIMIT 1` picks when called per-employee. An employee with no qualifying
 * revision is simply absent from the returned Map; callers must default a
 * miss to `null`, matching resolveLatestRevision's own null return.
 */
export async function resolveLatestRevisionsTx(tx: typeof db, tenantId: string, employeeIds: string[], month: string): Promise<Map<string, { newBasicMinor: bigint; effectiveDate: string }>> {
  const result = new Map<string, { newBasicMinor: bigint; effectiveDate: string }>();
  if (employeeIds.length === 0) return result;
  const rows = (await tx.execute(sql`
    SELECT DISTINCT ON (employee_id) employee_id, new_basic_minor, effective_date::text AS effective_date
    FROM payroll.payroll_salary_revisions
    WHERE tenant_id = ${tenantId}::uuid AND employee_id = ANY(${sql`ARRAY[${sql.join(employeeIds.map((id) => sql`${id}::uuid`), sql`, `)}]`})
      AND status = 'approved'
      AND effective_date <= ${month + "-01"}::date
    ORDER BY employee_id, effective_date DESC, created_at DESC
  `)) as unknown as Array<{ employee_id: string; new_basic_minor: string | number; effective_date: string }>;
  for (const r of rows) {
    result.set(r.employee_id, { newBasicMinor: BigInt(r.new_basic_minor), effectiveDate: r.effective_date });
  }
  return result;
}

/**
 * T-STAT F03 (statutory audit 2026-11-03): what one generateRetroArrears
 * pass found besides the arrear rows it raised. Reported on the run (audit
 * warnings) so payroll can act; nothing here is paid or recovered automatically.
 */
export interface RetroArrearsOutcome {
  /** Months covered by a salary revision with no approved / disbursed regular slip. Never presumed drawn at the old rate: their own regular run pays the revised rate (or raise a manual arrear if the month was paid outside the system). */
  notDrawnPeriods: string[];
  /** Months already drawn ABOVE what is due (e.g. an arrear paid on top of a slip at the revised rate). Reported, never auto-recovered: recovery is a decision for the owner. */
  overdrawn: Array<{ period: string; amountMinor: bigint }>;
  /** Months whose drawn pay is not a plain scale slip (FR 53 suspension, consolidated pay, a multi-month manual arrear): not arreared, settle by hand. */
  skippedPeriods: string[];
}

/** Source tag of the "due minus drawn" settlement rows (migration 0160). Legacy rows keep "revision". */
export const ARREARS_DMD_SOURCE = "revision_dmd";
const REVISION_SOURCES = new Set(["revision", ARREARS_DMD_SOURCE]);

type RetroSlip = { period: string; components: Array<{ code: string; type: string; amountMinor: number | string; lopDays?: number; daysInMonth?: number }> | null; pay_profile: string | null; suspended: boolean };
type RetroPrior = { from_period: string; to_period: string; component_code: string; source: string; difference_minor: string | number; pension_base_minor: string | number | null; old_amount_minor: string | number; new_amount_minor: string | number };
type RetroRevision = { new_basic_minor: string | number; eff_month: string };
type RetroDaRow = { effective_from: string; rate_bps: number | string };

/**
 * T-STAT review SF3: every input the arrears step needs, read ONCE for all
 * employees of a run (4 set-based, tenant-scoped reads on FORCE RLS tables)
 * instead of per employee. generateRetroArrears then only writes.
 */
export interface RetroArrearsPrefetch {
  runMonth: string;
  revisions: Map<string, RetroRevision[]>;
  daRows: RetroDaRow[];
  /** First month of a DA rate that took effect in the 12 months before the run month, or null. */
  daChangeFrom: string | null;
  slips: Map<string, RetroSlip[]>;
  prior: Map<string, RetroPrior[]>;
}

/** Per-run context for generateRetroArrears. */
export interface RetroArrearsRunContext {
  /** The run prefetch (prefetchRetroArrearsTx); omitted == read for this employee alone. */
  prefetch?: RetroArrearsPrefetch;
}

/** Slip pay lines that make up the monthly "pay" an arrear settles. */
const ARREAR_PAY_CODES = new Set(["BASIC", "DA", "HRA", "DEP_ALLOW"]);
/** Pay profiles whose slip is BASIC / DA / HRA (+ Option A allowance) on a pay scale. */
const SCALE_PAY_PROFILES = new Set(["govt_scale", "deputation_parent_scale", "deputation_post_scale"]);

/** YYYY-MM shifted by n months. */
export function addMonthsToPeriod(period: string, n: number): string {
  const [y, m] = period.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

const pushTo = <T,>(m: Map<string, T[]>, k: string, v: T) => { const xs = m.get(k); if (xs) xs.push(v); else m.set(k, [v]); };
const idArray = (ids: string[]) => sql`ARRAY[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}]`;

export async function prefetchRetroArrearsTx(tx: typeof db, tenantId: string, employeeIds: string[], runMonth: string): Promise<RetroArrearsPrefetch> {
  const pre: RetroArrearsPrefetch = { runMonth, revisions: new Map(), daRows: [], daChangeFrom: null, slips: new Map(), prior: new Map() };
  if (employeeIds.length === 0) return pre;
  const revs = (await tx.execute(sql`
    SELECT employee_id::text AS employee_id, new_basic_minor, to_char(effective_date, 'YYYY-MM') AS eff_month
    FROM payroll.payroll_salary_revisions
    WHERE tenant_id = ${tenantId}::uuid AND employee_id = ANY(${idArray(employeeIds)})
      AND status = 'approved' AND to_char(effective_date, 'YYYY-MM') < ${runMonth}
    ORDER BY employee_id, effective_date ASC, created_at ASC
  `)) as unknown as Array<RetroRevision & { employee_id: string }>;
  for (const r of revs) pushTo(pre.revisions, r.employee_id, r);
  pre.daRows = (await tx.execute(sql`
    SELECT effective_from::text AS effective_from, rate_bps
    FROM payroll.dearness_allowance_rates WHERE tenant_id = ${tenantId}::uuid ORDER BY effective_from ASC
  `)) as unknown as RetroDaRow[];
  const lookback = addMonthsToPeriod(runMonth, -12);
  pre.daChangeFrom = pre.daRows.map((d) => d.effective_from.slice(0, 7)).find((m) => m >= lookback && m < runMonth) ?? null;
  const starts = [...[...pre.revisions.values()].map((rs) => rs[0]!.eff_month), ...(pre.daChangeFrom ? [pre.daChangeFrom] : [])].sort();
  const windowStart = starts[0];
  if (!windowStart || windowStart >= runMonth) return pre;
  const slips = (await tx.execute(sql`
    SELECT s.employee_id::text AS employee_id, r.month::text AS period, s.components, s.pay_profile,
           EXISTS (SELECT 1 FROM payroll.payroll_run_suspensions x
                   WHERE x.tenant_id = s.tenant_id AND x.run_id = s.run_id AND x.employee_id = s.employee_id) AS suspended
    FROM payroll.payroll_slips s
    JOIN payroll.payroll_runs r ON r.id = s.run_id AND r.tenant_id = s.tenant_id
    WHERE s.tenant_id = ${tenantId}::uuid AND s.employee_id = ANY(${idArray(employeeIds)})
      AND r.run_type = 'regular' AND r.status IN ('approved', 'disbursed')
      AND r.month >= ${windowStart} AND r.month < ${runMonth}
  `)) as unknown as Array<RetroSlip & { employee_id: string }>;
  for (const sl of slips) pushTo(pre.slips, sl.employee_id, sl);
  const prior = (await tx.execute(sql`
    SELECT employee_id::text AS employee_id, from_period, to_period, component_code, source, difference_minor, pension_base_minor,
           old_amount_minor, new_amount_minor
    FROM payroll.payroll_arrears
    WHERE tenant_id = ${tenantId}::uuid AND employee_id = ANY(${idArray(employeeIds)})
      AND status <> 'rejected' AND from_period < ${runMonth} AND to_period >= ${windowStart}
  `)) as unknown as Array<RetroPrior & { employee_id: string }>;
  for (const a of prior) pushTo(pre.prior, a.employee_id, a);
  return pre;
}

/**
 * Share of a month the drawn slip actually paid, as num/den. UAT L2-N5: a LOP
 * line that records its days (every slip from this fix on, where LOP also falls
 * on HRA and, for days out of service, on structure allowances) gives the share
 * exactly: (days in month - LOP days) / days in month. Older slips: their LOP
 * fell on Basic + DA + allowance only, so (Basic + DA + allowance - LOP) /
 * (Basic + DA + allowance).
 */
function payableShare(lopBase: bigint, lop: bigint, lopDays?: { days: bigint; daysInMonth: bigint }): { num: bigint; den: bigint } {
  if (lopDays && lopDays.daysInMonth > 0n) {
    const paid = lopDays.daysInMonth - lopDays.days;
    return { num: paid > 0n ? paid : 0n, den: lopDays.daysInMonth };
  }
  if (lopBase <= 0n) return lop > 0n ? { num: 0n, den: 1n } : { num: 1n, den: 1n };
  const paid = lopBase - lop;
  return { num: paid > 0n ? paid : 0n, den: lopBase };
}

/**
 * Retro arrears, T-STAT F03 -- "due minus drawn" (ERP-head decision under the
 * owner delegated authority, FIX-QUEUE 2026-11-03), with the review B1 fix:
 *
 *   arrear(month) = (due for the full month - drawn earning lines)
 *                   x payable share of the month - arrears already raised
 *
 *   due   = Basic of the LATEST approved revision in force for the month (or
 *           the Basic drawn when none applies) + DA at the rate now recorded
 *           for the month + HRA (tier from that rate, floor in force then)
 *           + the Option A deputation allowance;
 *   drawn = BASIC / DA / HRA / DEP_ALLOW lines of the regular slips of
 *           APPROVED or DISBURSED runs for the month;
 *   payable share = 1 - LOP / (Basic + DA + DEP_ALLOW) of those slips -- the
 *           run recovers unpaid days (EOL, LOP, days before joining or after
 *           leaving) as that LOP deduction, so a full EOL month owes nothing
 *           and a month joined on the 20th owes 12/31 of the difference.
 *
 * Months considered: from the first back-dated revision, and from the first
 * DA rate that took effect in the last 12 months. A month is re-priced only
 * when something is being settled for it: a salary revision applies to it,
 * the DA rate in force for it was recorded AFTER its slip was computed (a
 * retrospective DA order), or arrears were already raised for it (so an
 * overpayment is seen). A month already priced with the rate in force is
 * never re-priced (no blanket 12-month window).
 *
 * A month with NO drawn slip is never presumed drawn at the old rate (that
 * presumption paid UATG1-34285 December twice): it is left to its own
 * regular run and reported. A negative difference is recovered only when it
 * is a genuine back-dated pay decrease against the slip itself (H1); a month
 * overdrawn by arrears already paid is reported, not reversed.
 *
 * Rows: source revision_dmd, settled_in_period = runMonth, pension_base_minor
 * = the Basic + DA part (M-NPS), deduped on ux_payroll_arrears_dmd_settled.
 * Idempotent: a re-processed run sees its own rows as drawn. Historical slips
 * and arrears are never changed. With the run prefetch this issues no reads.
 */
export async function generateRetroArrears(
  tx: typeof db,
  tenantId: string,
  employeeId: string,
  runMonth: string,
  cityClass: CityClass,
  actorId: string,
  /**
   * PAY-PROFILES. Every field optional; omitted == the exact legacy formula.
   *  - hraFloorForPeriod: HRA minimum floor in force for a period (paise);
   *  - daRateBpsOverride: price every period at this DA rate instead of the
   *    period central rate (parent-State-DA deputationist: the plan rate);
   *  - deputationAllowanceForPeriod: Option A DEP_ALLOW for a basic in a
   *    period (with that period rule) -- part of the pay due.
   */
  profileOpts?: {
    hraFloorForPeriod?: (period: string) => bigint;
    daRateBpsOverride?: bigint;
    deputationAllowanceForPeriod?: (period: string, basicMinor: bigint) => bigint;
  },
  runContext: RetroArrearsRunContext = {},
): Promise<RetroArrearsOutcome> {
  const outcome: RetroArrearsOutcome = { notDrawnPeriods: [], overdrawn: [], skippedPeriods: [] };
  const pre = runContext.prefetch ?? await prefetchRetroArrearsTx(tx, tenantId, [employeeId], runMonth);
  const hraFloorForPeriod = profileOpts?.hraFloorForPeriod;
  const depForPeriod = profileOpts?.deputationAllowanceForPeriod;
  const override = profileOpts?.daRateBpsOverride;
  const revs = pre.revisions.get(employeeId) ?? [];
  // A DA order only moves the pay due when the central DA rate is used.
  const daChangeFrom = override != null ? null : pre.daChangeFrom;
  const starts = [revs[0]?.eff_month, daChangeFrom ?? undefined].filter((x): x is string => !!x).sort();
  const windowStart = starts[0];
  if (!windowStart || windowStart >= runMonth) return outcome;

  const daRowFor = (period: string): RetroDaRow | undefined => {
    let row: RetroDaRow | undefined;
    for (const d of pre.daRows) if (d.effective_from <= `${period}-01`) row = d;
    return row;
  };
  const daRateFor = async (period: string): Promise<bigint> => {
    if (override != null) return override;
    const row = daRowFor(period);
    return row ? BigInt(row.rate_bps) : resolveDaRateBps(tx, tenantId, period); // no row: the same DA_RATE_NOT_CONFIGURED failure
  };
  const slipsOf = pre.slips.get(employeeId) ?? [];
  const prior = pre.prior.get(employeeId) ?? [];

  for (let period = windowStart; period < runMonth; period = addMonthsToPeriod(period, 1)) {
    const drawnSlips = slipsOf.filter((sl) => sl.period === period);
    let rev: RetroRevision | undefined;
    for (const r of revs) if (r.eff_month <= period) rev = r; // latest in force (ordered ASC)
    if (drawnSlips.length === 0) {
      // Nothing drawn: nothing to arrear. Reported only when a salary revision covers the month.
      if (rev) outcome.notDrawnPeriods.push(period);
      continue;
    }
    const priorRows = prior.filter((a) => a.from_period === period && a.to_period === period);
    // Delta review: a DA change is detected from the slip itself -- the DA it
    // drew differs from basic x the DA rate applicable for the month NOW
    // (integer paise, exact compare). Catches a retrospective DA order, a rate
    // edited in place and a slip drawn at a stale rate alike; a month drawn at
    // the rate in force is never re-priced. No rate configured for the month:
    // not a DA change (and never a DA_RATE_NOT_CONFIGURED failure from here).
    const rowRate = override ?? (daRowFor(period) ? BigInt(daRowFor(period)!.rate_bps) : null);
    const staleDa = rowRate != null && drawnSlips.some((sl) => {
      if (sl.suspended || (sl.pay_profile != null && !SCALE_PAY_PROFILES.has(sl.pay_profile))) return false;
      let b = 0n, d = 0n;
      for (const c of sl.components ?? []) {
        if (c.type !== "earning") continue;
        if (c.code === "BASIC") b += BigInt(c.amountMinor);
        if (c.code === "DA") d += BigInt(c.amountMinor);
      }
      return d !== roundRupee((b * rowRate) / 10000n);
    });
    // Only months where something is being settled are re-priced.
    if (!rev && !staleDa && priorRows.length === 0) continue;
    const manualSpan = prior.some((a) => !REVISION_SOURCES.has(a.source) && a.from_period !== a.to_period
      && a.from_period <= period && a.to_period >= period && (ARREAR_PAY_CODES.has(a.component_code) || a.component_code === "ARREAR"));
    if (manualSpan || drawnSlips.some((sl) => sl.suspended || (sl.pay_profile != null && !SCALE_PAY_PROFILES.has(sl.pay_profile)))) {
      outcome.skippedPeriods.push(period);
      continue;
    }

    let drawnBasic = 0n, drawnDa = 0n, drawnDep = 0n, drawnPay = 0n, lop = 0n;
    // UAT L2-N5: LOP days recorded on the LOP lines (hundredths of a day); null when any LOP line predates them.
    let lopHundredths: bigint | null = 0n, lopDim: bigint | null = null;
    for (const sl of drawnSlips) {
      for (const c of sl.components ?? []) {
        const amt = BigInt(c.amountMinor);
        if (c.type === "deduction") {
          if (c.code === "LOP") {
            lop += amt;
            if (lopHundredths != null && typeof c.lopDays === "number" && typeof c.daysInMonth === "number" && c.daysInMonth > 0) {
              lopHundredths += BigInt(Math.round(c.lopDays * 100));
              lopDim = BigInt(c.daysInMonth);
            } else lopHundredths = null;
          }
          continue;
        }
        if (c.type !== "earning") continue;
        if (c.code === "BASIC") drawnBasic += amt;
        if (c.code === "DA") drawnDa += amt;
        if (c.code === "DEP_ALLOW") drawnDep += amt;
        if (ARREAR_PAY_CODES.has(c.code) && (c.code !== "DEP_ALLOW" || depForPeriod)) drawnPay += amt;
      }
    }

    const dueBasic = rev ? BigInt(rev.new_basic_minor) : drawnBasic;
    const rate = await daRateFor(period);
    const dueDa = roundRupee((dueBasic * rate) / 10000n);
    const dueHra = govtHraMinor(dueBasic, cityClass, rate, hraFloorForPeriod ? hraFloorForPeriod(period) : 0n);
    const dueDep = depForPeriod ? depForPeriod(period, dueBasic) : 0n;
    const due = dueBasic + dueDa + dueHra + dueDep;

    // B1: only the payable share of the month is owed (LOP / EOL / joining / leaving days).
    const share = payableShare(drawnBasic + drawnDa + drawnDep, lop,
      lop > 0n && lopHundredths != null && lopDim != null ? { days: lopHundredths, daysInMonth: lopDim * 100n } : undefined);
    const scale = (x: bigint): bigint => roundRupee((x * share.num) / share.den);

    // Arrears already raised for this month count as drawn.
    let priorNet = 0n, priorPension = 0n;
    for (const a of priorRows) {
      const sign = a.component_code === "ARREAR_RECOVERY" ? -1n : 1n;
      const diff = BigInt(a.difference_minor);
      if (REVISION_SOURCES.has(a.source)) {
        priorNet += sign * diff;
        if (a.pension_base_minor != null) priorPension += sign * BigInt(a.pension_base_minor);
        else {
          // Pre-0160 row: old/new are the revision basics; its Basic + DA part at the month rate.
          const basicDelta = BigInt(a.new_amount_minor) - BigInt(a.old_amount_minor);
          priorPension += basicDelta + roundRupee((basicDelta * rate) / 10000n);
        }
      } else if (ARREAR_PAY_CODES.has(a.component_code) || a.component_code === "ARREAR" || a.component_code === "ARREAR_RECOVERY") {
        priorNet += sign * diff;
        if (a.component_code === "BASIC" || a.component_code === "DA") priorPension += sign * diff;
      }
    }

    const diff = scale(due - drawnPay) - priorNet;
    const pensionDiff = scale(dueBasic + dueDa - drawnBasic - drawnDa) - priorPension;
    if (diff === 0n) continue;
    if (diff < 0n) {
      // H1: only a genuine back-dated pay decrease against the slip itself is recovered.
      const genuineDecrease = priorNet === 0n && rev != null && BigInt(rev.new_basic_minor) < drawnBasic;
      if (!genuineDecrease) { outcome.overdrawn.push({ period, amountMinor: -diff }); continue; }
    }
    // H1: a negative difference is an overpayment RECOVERED as a floor-protected
    // ARREAR_RECOVERY deduction (positive magnitude), never a negative earning.
    const isRecovery = diff < 0n;
    const componentCode = isRecovery ? "ARREAR_RECOVERY" : "ARREAR";
    const storedDiff = isRecovery ? -diff : diff;
    const storedPension = isRecovery ? -pensionDiff : pensionDiff;
    const reason = isRecovery
      ? "salary revision overpayment recovery (drawn above due)"
      : "salary / DA revision arrears (due minus drawn)";
    await tx.execute(sql`
      INSERT INTO payroll.payroll_arrears
        (tenant_id, employee_id, component_code, from_period, to_period,
         old_amount_minor, new_amount_minor, difference_minor, pension_base_minor, settled_in_period,
         reason, status, source, created_by)
      VALUES
        (${tenantId}::uuid, ${employeeId}::uuid, ${componentCode}, ${period}, ${period},
         ${(drawnPay + priorNet).toString()}::bigint, ${due.toString()}::bigint, ${storedDiff.toString()}::bigint,
         ${storedPension.toString()}::bigint, ${runMonth},
         ${reason}, 'approved', ${ARREARS_DMD_SOURCE}, ${actorId}::uuid)
      ON CONFLICT (tenant_id, employee_id, component_code, from_period, settled_in_period) WHERE source = 'revision_dmd'
      DO NOTHING
    `);
  }
  return outcome;
}

/**
 * P1: pull this employee's recorded-but-unpaid earnings (arrears, bonus,
 * reimbursements) that are due in/by the run month, and return them as ad-hoc
 * EARNING components plus the source row ids to mark consumed after the slip is
 * persisted. Arrears: status in (pending,approved) up to run month; bonus:
 * approved; reimbursements: approved up to run month.
 */
export async function collectAdHocEarnings(
  tx: typeof db,
  tenantId: string,
  employeeId: string,
  runMonth: string,
): Promise<{
  components: Array<{ code: string; name: string; type: "earning" | "deduction"; amountMinor: bigint }>;
  arrearIds: string[]; bonusIds: string[]; reimbIds: string[];
  /** T-STAT M-NPS: the Basic + DA part of the collected arrears (recoveries negative), for the NPS base. */
  arrearPensionBaseMinor: bigint;
  /** Legacy revision arrears whose month has no DA rate configured: their DA part is NOT in the NPS base (reported on the run). */
  pensionBaseDaMissingPeriods: string[];
}> {
  const components: Array<{ code: string; name: string; type: "earning" | "deduction"; amountMinor: bigint }> = [];
  // C1: lock the candidate rows FOR UPDATE so a concurrent (regular vs
  // supplementary) run cannot also collect+pay the same unconsumed rows. The
  // lock is held to the end of the surrounding processPayrollRun transaction;
  // the second run blocks here and, once the first commits its consume markers,
  // re-reads with the marker-IS-NULL filter and sees nothing left to pay.
  const arrears = (await tx.execute(sql`
    SELECT id, component_code, difference_minor, source, pension_base_minor, old_amount_minor, new_amount_minor, from_period
    FROM payroll.payroll_arrears
    WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid
      AND (status = 'approved'
           OR (status = 'pending'
               -- GAP-PAYROLL-ARREARS-03: a pending MANUAL arrear is paid only when
               -- the tenant has switched approval off (default: approval required).
               AND NOT COALESCE((SELECT arrears_approval_required FROM payroll.payroll_settings
                                  WHERE tenant_id = ${tenantId}::uuid), true)))
      AND run_id IS NULL
      AND from_period <= ${runMonth}
    ORDER BY from_period
    FOR UPDATE
  `)) as unknown as Array<{ id: string; component_code: string; difference_minor: string | number; source: string; pension_base_minor: string | number | null; old_amount_minor: string | number; new_amount_minor: string | number; from_period: string }>;
  // T-STAT M-NPS: the Basic + DA part of each arrear joins the NPS base.
  //  - revision arrears written since 0160 carry it (pension_base_minor);
  //  - an older revision arrear (NULL): old/new are the revision basics, so its
  //    Basic + DA part is the basic delta plus DA on it at that month rate;
  //  - a manual BASIC or DA arrear is wholly Basic + DA; HRA / other heads are not.
  let arrearPensionBaseMinor = 0n;
  const pensionBaseDaMissingPeriods: string[] = [];
  for (const a of arrears) {
    const amt = BigInt(a.difference_minor);
    const sign = a.component_code === "ARREAR_RECOVERY" ? -1n : 1n;
    if (a.pension_base_minor != null) {
      arrearPensionBaseMinor += sign * BigInt(a.pension_base_minor);
    } else if (REVISION_SOURCES.has(a.source)) {
      const basicDelta = BigInt(a.new_amount_minor) - BigInt(a.old_amount_minor);
      // Review SF3: no silent 0n -- a month with no DA rate is reported on the run.
      let rate = 0n;
      try { rate = await resolveDaRateBps(tx, tenantId, a.from_period); } catch { pensionBaseDaMissingPeriods.push(a.from_period); }
      arrearPensionBaseMinor += basicDelta + roundRupee((basicDelta * rate) / 10000n);
    } else if (a.component_code === "BASIC" || a.component_code === "DA") {
      arrearPensionBaseMinor += amt;
    }
    if (amt === 0n) continue;
    // H1: ARREAR_RECOVERY rows are overpayment recoveries — emit them as a
    // floor-protected DEDUCTION (positive magnitude), not a negative earning.
    if (a.component_code === "ARREAR_RECOVERY") {
      components.push({ code: "ARREAR_RECOVERY", name: "Arrears Recovery", type: "deduction", amountMinor: amt });
    } else {
      components.push({ code: "ARREAR", name: "Arrears", type: "earning", amountMinor: amt });
    }
  }
  const bonus = (await tx.execute(sql`
    SELECT id, bonus_amount_minor FROM payroll.payroll_bonus
    WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid
      AND status = 'approved' AND paid_in_run_id IS NULL
    FOR UPDATE
  `)) as unknown as Array<{ id: string; bonus_amount_minor: string | number }>;
  for (const b of bonus) {
    const amt = BigInt(b.bonus_amount_minor);
    if (amt !== 0n) components.push({ code: "BONUS", name: "Bonus", type: "earning", amountMinor: amt });
  }
  const reimb = (await tx.execute(sql`
    SELECT id, amount_minor FROM payroll.payroll_reimbursements
    WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid
      AND status = 'approved' AND paid_in_run_id IS NULL
      AND period <= ${runMonth}
    FOR UPDATE
  `)) as unknown as Array<{ id: string; amount_minor: string | number }>;
  for (const r of reimb) {
    const amt = BigInt(r.amount_minor);
    if (amt !== 0n) components.push({ code: "REIMB", name: "Reimbursement", type: "earning", amountMinor: amt });
  }
  return {
    components,
    arrearIds: arrears.map((a) => a.id),
    bonusIds: bonus.map((b) => b.id),
    reimbIds: reimb.map((r) => r.id),
    arrearPensionBaseMinor,
    pensionBaseDaMissingPeriods,
  };
}

const AUDIT = "audit.event.record";
const log = pino({ name: "payroll-consumer" });

/**
 * PR #2454 delta review: the audit of a send-back / stuck-run failure carries
 * every row the unwind touched (ids and paise amounts, no names), so the
 * reversal can be rebuilt from the trail: one run event (counts, loan
 * repayments deleted, loans restored before/after, arrears deleted / released,
 * bonus and reimbursement usage released) plus one statutory_rows_removed event
 * per slip with its removed ledger rows (the #2449 exclusion pattern).
 */
async function auditUnwind(
  tx: Parameters<typeof audit>[0], msg: Parameters<typeof audit>[1], action: string, runId: string,
  details: Record<string, unknown>, unwound: RunUnwind,
): Promise<void> {
  const { statutoryRows, ...rest } = unwound;
  await audit(tx, msg, action, "payroll_run", runId, { ...details, ...rest });
  const bySlip = new Map<string, typeof statutoryRows>();
  for (const r of statutoryRows) bySlip.set(r.slipId, [...(bySlip.get(r.slipId) ?? []), r]);
  for (const [slipId, rows] of bySlip) {
    await audit(tx, msg, "statutory_rows_removed", "payroll_slip", slipId, {
      runId, employeeId: rows[0]?.employeeId, reason: details.reason, cause: action, removedRows: rows,
    });
  }
}
const EFT_INITIATE = "finance.payment.eft.initiate";
// Sentinel structure id for runs that have no salary structure (pensioner runs).
const NIL_STRUCTURE_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Multi-DDO: the set of department ids that belong to a DDO for the tenant.
 * Returns null when no mapping exists (caller then pays the whole tenant — the
 * legacy whole-tenant run). When a ddoCode is given but unmapped, an empty set
 * is returned so the run pays nobody rather than silently paying everyone.
 *
 * FORCE-RLS fix: this used to run as a bare `db.execute()` outside any
 * `db.transaction()`/`scopedRead()`, so under the NOBYPASSRLS `payroll_svc`
 * role no `app.tenant_id` GUC was ever set and the fail-closed RLS policy on
 * payroll.payroll_ddo_departments silently returned zero rows even for a
 * genuinely-mapped DDO -- every DDO-scoped run paid nobody, indistinguishable
 * from "this DDO really has no departments mapped". Same shape and fix as
 * resolveDaRateBps above: take `tx` and let the caller supply it via
 * scopedRead, so the wrapper sets the GUC before this reads.
 *
 * Safety net: now that the read is correctly tenant-scoped, an empty result
 * is narrowed further -- a ddoCode that isn't even a registered DDO for this
 * tenant (payroll.payroll_ddos) is a real input error (typo'd/unknown code)
 * and throws loudly; a ddoCode that IS registered but currently has zero
 * mapped departments is left as the documented "pays nobody" empty set,
 * since that is a plausible, legitimate state for a real (if newly set up,
 * or intentionally empty) DDO and a naive "throw on empty" would be noisy
 * false-positive churn for it.
 */
export async function resolveDdoDepartments(tx: typeof db, tenantId: string, ddoCode: string | null): Promise<Set<string> | null> {
  if (!ddoCode) return null;
  const rows = (await tx.execute(sql`
    SELECT department_id FROM payroll.payroll_ddo_departments
    WHERE tenant_id = ${tenantId}::uuid AND ddo_code = ${ddoCode}
  `)) as unknown as Array<{ department_id: string }>;
  if (rows.length === 0) {
    const ddo = (await tx.execute(sql`
      SELECT 1 FROM payroll.payroll_ddos WHERE tenant_id = ${tenantId}::uuid AND ddo_code = ${ddoCode} LIMIT 1
    `)) as unknown as Array<unknown>;
    if (ddo.length === 0) {
      throw new NonRetryableError(`DDO_NOT_FOUND: ddoCode ${ddoCode} is not a registered DDO for tenant ${tenantId}`);
    }
  }
  return new Set(rows.map((r) => r.department_id));
}

export function registerPayrollConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);
  registerFin03Consumers(queue);
  registerPtVersionConsumers(queue);
  registerStatutorySeamsConsumers(queue);
  registerPayGroupConsumers(queue);
  queue.subscribe(COMMANDS.structureCreate, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; name: string; description?: string; isDefault: boolean };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.insertStructure(tx, {
        id: p.id, tenantId: p.tenantId, name: p.name,
        description: p.description ?? null, isDefault: p.isDefault, status: "active",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "create", "payroll_structure", p.id);
    });
  });

  // runCreate triggers processPayrollRun/processPensionRun which iterates every
  // employee; 300s prevents redelivery of a still-running large-tenant run.
  queue.subscribe(COMMANDS.runCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; runNo: string; month: string;
      departmentId?: string; structureId?: string; runType?: string; ddoCode?: string; payGroupId?: string;
    };
    const runType: "regular" | "supplementary" | "arrears" | "pensioner" =
      p.runType === "supplementary" || p.runType === "arrears" || p.runType === "pensioner" ? p.runType : "regular";
    const ddoCode = p.ddoCode ?? null;
    let created = true;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // P3 (Iter2): the dup-guard blocks only a second *regular* run per
      // tenant+month+DDO. Supplementary/arrears/pensioner (off-cycle) runs are
      // allowed alongside the regular run. The DB partial-unique index enforces
      // the same rule (COALESCE(ddo_code,'__ALL__')) as a belt-and-suspenders
      // guard — so two DDOs each get one regular run in the same month.
      if (runType === "regular") {
        // Concurrency fix (see commands.ts's createRun for the full story):
        // the row + its "create" audit event for a *regular* run are now
        // created synchronously by commands.ts, under this exact advisory
        // lock, BEFORE this message is ever published. Normal path: the row
        // already exists by the time this message is picked up, so there's
        // nothing left to create here — fall through to the per-employee
        // processing below (still fully async, unaffected by this fix).
        const already = (await tx.execute(sql`
          SELECT 1 FROM payroll.payroll_runs WHERE id = ${p.id}::uuid AND tenant_id = ${p.tenantId}::uuid LIMIT 1
        `)) as unknown as Array<unknown>;
        if (already.length > 0) return;

        // Defensive fallback only, for a message that somehow reaches this
        // handler without having gone through that synchronous path (no
        // other producer of COMMANDS.runCreate exists in this codebase
        // today, but this keeps the handler correct on its own rather than
        // silently assuming that holds forever).
        //
        // round2 fix: this check-and-insert is not atomic under READ
        // COMMITTED on its own. Two attempts for the same tenant+month+DDO
        // landing close together can both run the SELECT below before either
        // has committed an INSERT, so neither sees the other — both pass,
        // both attempt repo.insertRun, and the DB's partial-unique index
        // (ux_payroll_runs_tenant_month_ddo_regular) stops the loser's
        // INSERT, but that surfaces as a raw constraint-violation rather than
        // this handler's own well-understood DUPLICATE_RUN_FOR_PERIOD
        // rejection. The transaction-scoped advisory lock below, keyed on
        // the same period the unique index protects, serializes that: the
        // loser blocks here until the winner commits (releasing the lock),
        // then re-runs the SELECT below, now sees the committed row, and
        // throws the same clean DUPLICATE_RUN_FOR_PERIOD DomainError as the
        // ordinary (non-race) duplicate case — which the queue consumer
        // already logs (queue_consumer_error) and eventually dead-letters
        // like any other failed handler, instead of racing the INSERT and
        // losing to a raw unique-violation with no clean rejection path.
        // Mirrors the established pattern in audit-service's chain-append
        // guard and hrms-service's GPF/CPF/NPS ledger locks (hashtextextended
        // keyed on the same columns the invariant is scoped to).
        const lockKey = `payroll_run:${p.tenantId}:${p.month}:${ddoCode ?? "__ALL__"}:regular`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);

        const dup = (await tx.execute(sql`
          SELECT 1 FROM payroll.payroll_runs
          WHERE tenant_id = ${p.tenantId}::uuid AND month = ${p.month}
            AND status NOT IN ('failed', 'cancelled') AND run_type = 'regular'
            AND COALESCE(ddo_code, '__ALL__') = ${ddoCode ?? "__ALL__"}
            AND pay_group_id IS NULL
          LIMIT 1
        `)) as unknown as Array<unknown>;
        if (dup.length > 0) {
          throw new DomainError("DUPLICATE_RUN_FOR_PERIOD", `a regular payroll run already exists for ${p.month}${ddoCode ? ` (DDO ${ddoCode})` : ""}`);
        }
      }
      await repo.insertRun(tx, {
        id: p.id, tenantId: p.tenantId, runNo: p.runNo, month: p.month,
        departmentId: p.departmentId ?? null, structureId: p.structureId ?? NIL_STRUCTURE_ID,
        runType, ddoCode,
        totalGrossMinor: 0n, totalNetMinor: 0n, currency: "INR", status: "processing",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "create", "payroll_run", p.id);
    }).catch(async (err: unknown) => {
      // UAT P3 b19 D-16: the run number is already used by this tenant (a
      // racing duplicate past the route pre-check). Retrying can never
      // succeed, so this is terminal: ack the message (marked processed, so a
      // redelivery is a no-op) with a failure audit record instead of looping
      // into the DLQ. No run row exists for p.id, so there is nothing to process.
      if (!isRunNoUniqueViolation(err)) throw err;
      created = false;
      await recordDuplicateRunNo(msg, p);
    });
    if (!created) return;
    await cache.invalidate(cache.makeKey(msg.tenantId, "payroll_run", p.id));
    try {
      if (runType === "pensioner") {
        await processPensionRun(msg, { id: p.id, tenantId: p.tenantId, month: p.month, ddoCode });
      } else {
        await processPayrollRun(msg, { ...p, structureId: p.structureId ?? NIL_STRUCTURE_ID, runType, ddoCode, payGroupId: p.payGroupId ?? null });
      }
    } catch (err) {
      // payroll-critical fix: record WHY, not just that, this run failed
      // (migration 0046 last_error) -- previously the reason only ever
      // reached the queue's own error log/DLQ, and the run row itself gave
      // no distinguishable signal (see routes.ts/queries.ts's mapRunStatus
      // fix and the runs-list UI fix in this same change, which depend on a
      // real 'failed' status reaching the frontend at all). Truncated: this
      // is a display aid, not a full diagnostic log -- the queue/DLQ still
      // gets the untruncated error via the rethrow below.
      const reason = (err instanceof Error ? err.message : String(err)).slice(0, 2000);
      await db.transaction(async (tx) => {
        // UAT L2-N3: only a run still being computed is failed; a redelivered
        // pass that throws on an already computed / approved / disbursed run
        // must not overwrite that state (processing -> failed is the only
        // failure transition).
        const current = await repo.findRunByIdForUpdateTx(tx, p.id);
        if (current && current.status !== "processing") return;
        await repo.updateRun(tx, p.id, { status: "failed", lastError: reason, updatedBy: msg.actorId });
        // GAP-PAYROLL-REGISTER-WRITER: a failed run never counts in the
        // register/comparison. This pass's rows already rolled back with its
        // slips; this removes any left by an earlier, committed pass.
        await clearRunRegister(tx as unknown as typeof db, p.tenantId, p.id);
      });
      throw err;
    }
  }, { visibilityTimeout: 300 });

  queue.subscribe(COMMANDS.runApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; approvedBy: string; reason?: string; zeroBasicExclusions?: ZeroBasicExclusion[]; arrearsAcknowledgements?: ArrearsAcknowledgement[]; netPayAcknowledgements?: NetPayAcknowledgement[]; tdsAcknowledgements?: TdsAcknowledgement[] };
    // The envelope is authoritative for the tenant; a payload naming another tenant is refused.
    if (p.tenantId !== msg.tenantId) throw new NonRetryableError(`TENANT_MISMATCH: payroll run ${p.id} approval rejected`);
    // M9: how this tenant's salary reaches the books (a settings read and, if no override, an admin-service lookup: outside the transaction).
    const ledgerMode = await resolveLedgerMode(msg.tenantId);
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const run = await repo.findRunByIdForUpdateTx(tx, p.id);
      if (!run) throw new Error(`payroll run ${p.id} not found`);
      // Duplicate approve (double-click / retry): the run is already approved or beyond -> no-op.
      // This state guard (under the row lock above) replaces the old stable-messageId inbox dedup.
      if (run.status === "approved" || run.status === "disbursed") return;
      // Iter2: maker-checker — the approver must differ from the run creator.
      if (run.createdBy === p.approvedBy) {
        throw new DomainError("SELF_APPROVAL_FORBIDDEN", "payroll run approver must differ from its creator");
      }
      // UAT L2-N3: re-checked under the row lock -- only a computed run is approved
      // (never one still "processing"); the command already answered 409 for this.
      const approveDenial = runActionDenial("approve", run.status);
      if (approveDenial) throw new NonRetryableError(`${approveDenial.code}: ${approveDenial.message}`);
      assertRunStatusTransition(run.status, "approved");
      // Reads through the caller's already-open `tx` (listSlipsByRunTx /
      // sumEmployerContribByRunTx), not the scopedRead-based variants, which
      // would open a SECOND, nested db.transaction() on the same connection
      // pool as this outer approval transaction and deadlock the pool once
      // enough concurrent runApprove calls are in-flight (pool.max) — see
      // .claude/skills/16-production-readiness-audit.md section 1.
      const slips = await repo.listSlipsByRunTx(tx, p.id, p.tenantId);
      // T-STAT M-ZERO / review SF4-5: re-assert, under the run lock, the guards approveRun applies synchronously.
      const zeroSlips = zeroBasicSlipsOf(slips);
      const exclusions = p.zeroBasicExclusions ?? [];
      const invalid = invalidZeroBasicExclusions(zeroSlips, exclusions);
      if (invalid.length > 0) throw new NonRetryableError(`${INVALID_ZERO_BASIC_EXCLUSION}: ${invalid.map((e) => e.employeeId).join(", ")}`);
      const zeroBasic = unexcludedZeroBasicSlips(zeroSlips, exclusions);
      if (zeroBasic.length > 0) throw new NonRetryableError(`${ZERO_BASIC_SLIPS}: ${zeroBasicSlipsMessage(zeroBasic)}`);
      const unacked = slipsCarryArrears(slips)
        ? unacknowledgedArrears(arrearsReviewOf(slips, await resolveArrearsReviewThresholdBps(tx as unknown as typeof db, p.tenantId)), p.arrearsAcknowledgements ?? [])
        : [];
      if (unacked.length > 0) throw new NonRetryableError(`${ARREARS_REVIEW_REQUIRED}: ${arrearsReviewMessage(unacked)}`);
      // UAT T-PERIOD D-02b: a slip that pays nothing is not approved unacknowledged.
      const unackedNet = unacknowledgedNonPositiveNet(nonPositiveNetSlipsOf(slips), p.netPayAcknowledgements ?? []);
      if (unackedNet.length > 0) throw new NonRetryableError(`${NET_PAY_NON_POSITIVE}: ${nonPositiveNetMessage(unackedNet)}`);
      // PR #2459 review B2: presumed months / an unrecoverable TDS shortfall need an acknowledgement.
      const tdsItems = tdsReviewOf(slips);
      const unackedTds = unacknowledgedTds(tdsItems, p.tdsAcknowledgements ?? []);
      if (unackedTds.length > 0) throw new NonRetryableError(`${unacknowledgedTdsCode(unackedTds)}: ${unacknowledgedTdsMessage(unackedTds)}`);
      // Defence in depth (PR #2458 delta review): the tenant policy "block" for unrecorded EPS eligibility is
      // re-asserted under the run lock, as approveRun already answered 409 for it synchronously.
      if ((await resolveEpsUnrecordedPolicy(tx as unknown as typeof db, p.tenantId)) === "block") {
        const epsIds = await statutoryRepo.epsUnrecordedEmployeeIdsByRunTx(tx as never, p.id, p.tenantId);
        if (epsIds.length > 0) {
          const noOf = new Map(slips.map((sl) => [sl.employeeId, sl.employeeNo]));
          throw new NonRetryableError(`${EPS_ELIGIBILITY_UNRECORDED}: EPS eligibility is not recorded for ${epsIds.length} EPF member(s): ${epsIds.slice(0, 20).map((e) => noOf.get(e) ?? e).join(", ")}`);
        }
      }
      // Review SF5: an excluded Rs 0-basic slip leaves the run -- status
      // "excluded" (not in any bank file: PAYABLE_SLIP_STATUSES is an
      // allow-list; never marked paid), one audit event per slip.
      const excludedIds = new Set(exclusions.map((e) => e.employeeId));
      const excludedSlips = zeroSlips.filter((z) => excludedIds.has(z.employeeId));
      for (const sl of excludedSlips) {
        await tx.execute(sql`UPDATE payroll.payroll_slips SET status = ${"excluded"}, updated_by = ${p.approvedBy}::uuid, updated_at = now()
          WHERE id = ${sl.id}::uuid AND tenant_id = ${p.tenantId}::uuid`);
        const ex = exclusions.find((e) => e.employeeId === sl.employeeId)!;
        await audit(tx, msg, "exclude", "payroll_slip", sl.id, { runId: p.id, employeeId: sl.employeeId, employeeNo: sl.employeeNo, reason: ex.reason });
        // Delta review D-B1: an excluded slip is never paid, so its statutory
        // ledger rows (PF / ESI / NPS / GPF / TDS) are removed in this same
        // transaction -- they would otherwise reach the GL accrual, the
        // returns, the TDS YTD and Form 16. Audited with what was removed.
        const removed = await statutoryRepo.deleteLedgerRowsForSlipTx(tx, sl.id, p.tenantId);
        await audit(tx, msg, "statutory_rows_removed", "payroll_slip", sl.id, {
          runId: p.id, employeeId: sl.employeeId, reason: ex.reason, removed: removed.counts, removedRows: removed.rows,
        });
      }
      const excludedSlipIds = new Set(excludedSlips.map((sl) => sl.id));
      const paySlips = slips.filter((sl) => !excludedSlipIds.has(sl.id));
      const totalGross = paySlips.reduce((s, sl) => s + sl.grossMinor, 0n);
      const totalNet = paySlips.reduce((s, sl) => s + sl.netPayMinor, 0n);
      const totalEmployerContrib = await statutoryRepo.sumEmployerContribByRunTx(tx, p.id, p.tenantId);
      // UAT b18: EDLI, EPF admin and the UPS pool share are accrued as their own lines.
      const employerCharges = await statutoryRepo.sumEmployerChargesByRunTx(tx, p.id, p.tenantId);
      // UAT P3 b19 D-10: the employee deductions split, so finance can credit
      // TDS / GPF / NPS / EPF / ESI / PT payable heads instead of one lump.
      const employeeStatutory = await statutoryRepo.sumEmployeeStatutoryByRunTx(tx, p.id, p.tenantId);
      const deductions = splitEmployeeDeductions({
        grossMinor: totalGross, netMinor: totalNet, ...employeeStatutory, ptMinor: ptOfSlips(paySlips),
      });
      if (deductions.negativeOther) {
        // The ledgers hold more than the slips deducted: the split is still
        // exact (other is negative), but someone must look at this run.
        log.warn({ runId: p.id, deductions: deductions.parts }, "payroll run approved: statutory ledgers exceed gross - net; employeeDeductionsMinor.other is negative");
        await audit(tx, msg, "run_deductions_split_warning", "payroll_run", p.id, {
          code: "NEGATIVE_OTHER_DEDUCTIONS", employeeDeductionsMinor: deductions.parts,
          totalGrossMinor: totalGross.toString(), totalNetMinor: totalNet.toString(),
        });
      }
      await repo.updateRun(tx, p.id, {
        status: "approved",
        totalGrossMinor: totalGross,
        totalNetMinor: totalNet,
        approvedBy: p.approvedBy,
        approvedAt: new Date(),
        updatedBy: msg.actorId,
        // M9: the mode this run lives in from now on (disburse, NACH return, reconcile and bank confirmation read it).
        ledgerMode,
      });
      // S8 G7: project costing (MIS). Off unless the tenant enabled it. It is a
      // reporting layer, so a failure here must never block the salary approval:
      // it runs in a savepoint, a failure is audited and can be redone with
      // POST /v1/payroll/project-costing/runs/:runId/generate.
      try {
        await (tx as unknown as { transaction: <T>(f: (sp: unknown) => Promise<T>) => Promise<T> })
          .transaction((sp) => recordRunProjectCostLinesTx(sp as never, msg, { id: p.id, month: run.month }));
      } catch (err) {
        log.error({ err, runId: p.id }, "project costing failed for an approved run; salary approval is unaffected");
        await audit(tx, msg, "project_cost_failed", "payroll_run", p.id, { error: (err as Error).message.slice(0, 300) });
      }
      // INT-FIX: only emit the finance GL accrual trigger when the run actually
      // accrued something. A run approved with zero slips (gross == 0) has no
      // salary to post; emitting it produced an all-zero journal that finance
      // correctly rejected and dead-lettered. The approval + notification below
      // still proceed; there is simply nothing to accrue to the GL.
      if (ledgerMode === "export") {
        // M9: a tenant without Finance. Nothing is sent to finance-service; the journal it would have posted is
        // stored here for the CSV / Tally export, in this same transaction (one per run: a redelivery adds none).
        if (totalGross > 0n) {
          const lines = accrualJournalLines({
            totalGrossMinor: totalGross, totalNetMinor: totalNet, totalEmployerContribMinor: totalEmployerContrib,
            edliMinor: employerCharges.edliMinor, epfAdminMinor: employerCharges.epfAdminMinor, upsPoolMinor: employerCharges.upsPoolMinor,
            employeeDeductionsMinor: deductions.parts,
          });
          await storeAndAuditJournal(tx, msg, { runId: p.id, month: run.month, stage: "accrual", postingDate: payMonthEndDate(run.month), lines });
        }
      } else if (totalGross > 0n) {
        await enqueue(tx, {
          topic: EVENTS.runApproved, eventType: EVENTS.runApproved,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: runApprovedPayload({
            runId: p.id, month: run.month, totalGrossMinor: totalGross, totalNetMinor: totalNet,
            totalEmployerContribMinor: totalEmployerContrib, ...employerCharges,
            employeeDeductionsMinor: deductions.parts,
            legalEntityId: run.legalEntityId ?? null,
          }),
        });
      }
      await enqueue(tx, {
        topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: buildNotificationPayload({
          eventType: "payroll.run.approved",
          recipient: p.approvedBy,
          variables: { runId: p.id, month: run.month },
        }),
      });
      const approveDetails = {
        ...(p.reason ? { reason: p.reason } : {}),
        ...(p.zeroBasicExclusions && p.zeroBasicExclusions.length > 0 ? { zeroBasicExclusions: p.zeroBasicExclusions } : {}),
        ...(p.arrearsAcknowledgements && p.arrearsAcknowledgements.length > 0 ? { arrearsAcknowledgements: p.arrearsAcknowledgements } : {}),
        // review nit: the acknowledged slip figures are recorded with the reason.
        ...(p.netPayAcknowledgements && p.netPayAcknowledgements.length > 0 ? { netPayAcknowledgements: p.netPayAcknowledgements.map((a) => {
          const sl = slips.find((s) => s.employeeId === a.employeeId);
          return { ...a, ...(sl ? { grossMinor: sl.grossMinor.toString(), totalDeductionsMinor: sl.totalDeductionsMinor.toString(), netPayMinor: sl.netPayMinor.toString() } : {}) };
        }) } : {}),
        ...(p.tdsAcknowledgements && p.tdsAcknowledgements.length > 0 ? { tdsAcknowledgements: p.tdsAcknowledgements.map((a) => ({
          ...a, items: tdsItems.filter((i) => i.employeeId === a.employeeId && i.requiresAck).map((i) => ({ kind: i.kind, amountMinor: i.amountMinor.toString(), presumedMonths: i.presumedMonths, finalMonth: i.finalMonth })),
        })) } : {}),
      };
      await audit(tx, msg, "approve", "payroll_run", p.id, Object.keys(approveDetails).length > 0 ? approveDetails : undefined);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "payroll_run", p.id));
  });

  queue.subscribe(COMMANDS.runDisburse, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason?: string; paymentOutsideSystem?: boolean };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const run = await repo.findRunByIdForUpdateTx(tx, p.id);
      if (!run) throw new Error(`payroll run ${p.id} not found`);
      // NEVER double-disburse: the row lock serialises racing disburse commands and this guard makes
      // every one after the first a no-op (no second status write, EFT_INITIATE or audit). Only a run
      // in `approved` proceeds (assertRunStatusTransition below). Replaces the stable-messageId dedup.
      if (run.status === "disbursed") return;
      // GAP-PAYROLL-DETAIL-02: maker-checker -- whoever approved the run cannot
      // be the one who releases the money. commands.ts rejects this
      // synchronously (403); this re-asserts it under the transaction so a
      // replayed or racing command can never bypass it.
      if (runMakerCheckerDenial("disburse", msg.actorId, { createdBy: run.createdBy, approvedBy: run.approvedBy })) {
        throw new DomainError(MAKER_CHECKER_VIOLATION, MAKER_CHECKER_MESSAGES.disburse);
      }
      // UAT L2-N3: only an approved run releases money (re-checked under the lock).
      const disburseDenial = runActionDenial("disburse", run.status);
      if (disburseDenial) throw new NonRetryableError(`${disburseDenial.code}: ${disburseDenial.message}`);
      assertRunStatusTransition(run.status, "disbursed");
      // M9: the run keeps the mode it was approved in, whatever the tenant's mode is now. A run approved before the
      // column existed (NULL) was approved on the finance path and is disbursed on it.
      const ledgerMode = run.ledgerMode === "export" ? "export" : "finance";
      // Iter2: reconcile the disbursed amount against the authoritative slip sum,
      // never the denormalized counter (which the audit found could drift).
      // listSlipsByRunTx (not listSlipsByRun/scopedRead) — same nested-
      // transaction deadlock class as runApprove above, but on the actual
      // EFT-initiation path: see .claude/skills/16-production-readiness-audit.md
      // section 1.
      const slips = await repo.listSlipsByRunTx(tx, p.id, p.tenantId);
      const slipNet = slips
        .filter((s) => s.status !== "exception" && s.status !== "excluded")
        .reduce((acc, s) => acc + s.netPayMinor, 0n);
      if (slipNet !== run.totalNetMinor) {
        throw new DomainError("DISBURSE_RECONCILIATION_FAILED", `run net ${run.totalNetMinor} != slip sum ${slipNet}`);
      }
      const disbursedAt = new Date();
      await repo.updateRun(tx, p.id, { status: "disbursed", disbursedAt, updatedBy: msg.actorId });
      // UAT T-PERIOD D-04: the payment date and the accrual amounts travel too,
      // so finance dates the settlement on the payment date and posts a
      // cash-basis accrual then (the amounts the approval event carried).
      const disbursedEmployerContrib = await statutoryRepo.sumEmployerContribByRunTx(tx, p.id, p.tenantId);
      const disbursedEmployerCharges = await statutoryRepo.sumEmployerChargesByRunTx(tx, p.id, p.tenantId);
      // UAT P3 b19 D-10: the employee deductions split travels too, so a cash-basis accrual posted on the
      // payment date credits the same TDS / GPF / NPS / EPF / ESI / PT heads as one posted on approval.
      // (finance falls back to the single 2102 leg if the parts do not add up to gross - net.)
      const disbursedEmployeeStatutory = await statutoryRepo.sumEmployeeStatutoryByRunTx(tx, p.id, p.tenantId);
      const disbursedDeductions = splitEmployeeDeductions({
        grossMinor: run.totalGrossMinor, netMinor: slipNet, ...disbursedEmployeeStatutory,
        ptMinor: ptOfSlips(slips.filter((sl) => sl.status !== "excluded")),
      });
      if (ledgerMode === "export") {
        // M9: no finance-service to settle the salary or instruct the bank. The settlement journal is stored for the export
        // and the bank file / NACH return / confirmation file mark the slips paid (ledger-export/consumer.ts, nach-return).
        const lines = settlementJournalLines(slipNet);
        if (lines.length > 0) {
          await storeAndAuditJournal(tx, msg, { runId: p.id, month: run.month, stage: "disbursement", postingDate: istDateOf(disbursedAt), lines });
        }
      } else {
      await enqueue(tx, {
        topic: EVENTS.runDisbursed, eventType: EVENTS.runDisbursed,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: runDisbursedPayload({
          runId: p.id, month: run.month, totalGrossMinor: run.totalGrossMinor, totalNetMinor: slipNet,
          totalEmployerContribMinor: disbursedEmployerContrib, ...disbursedEmployerCharges,
          employeeDeductionsMinor: disbursedDeductions.parts,
          legalEntityId: run.legalEntityId ?? null, disbursedAt,
        }),
      });
      await enqueue(tx, {
        topic: EFT_INITIATE, eventType: EFT_INITIATE,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          payrollRunId: p.id,
          amountMinor: slipNet.toString(),
          currency: run.currency,
          mode: "neft",
          pfmsTxnId: `PAYROLL-${p.id.slice(0, 8)}`,
        },
      });
      }
      await audit(tx, msg, "disburse", "payroll_run", p.id, p.reason || p.paymentOutsideSystem ? { ...(p.reason ? { reason: p.reason } : {}), ...(p.paymentOutsideSystem ? { paymentOutsideSystem: true } : {}) } : undefined);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "payroll_run", p.id));
  });

  queue.subscribe(COMMANDS.runRevert, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; revertedBy: string; reason?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const run = await repo.findRunByIdForUpdateTx(tx, p.id);
      if (!run) throw new Error(`payroll run ${p.id} not found`);
      // Duplicate revert: already back in draft -> no-op.
      if (run.status === "draft") return;
      const revertDenial = runActionDenial("revert", run.status);
      if (revertDenial) throw new NonRetryableError(`${revertDenial.code}: ${revertDenial.message}`);
      assertRunStatusTransition(run.status, "draft");
      await repo.updateRun(tx, p.id, { status: "draft", updatedBy: msg.actorId });
      await audit(tx, msg, "revert", "payroll_run", p.id, p.reason ? { reason: p.reason } : undefined);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "payroll_run", p.id));
  });

  // UAT L2-N3 review: send a computed run back (computed -> failed). Payroll
  // admin, mandatory reason, maker-checker neutral (any payroll admin, the maker
  // included, may stop a wrong computation). The pass is unwound in the same
  // transaction (run-unwind.ts) so the period can be computed again from scratch.
  queue.subscribe(COMMANDS.runReject, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; rejectedBy: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const run = await repo.findRunByIdForUpdateTx(tx, p.id);
      if (!run) throw new Error(`payroll run ${p.id} not found`);
      if (run.status === "failed") return; // duplicate send-back
      const denial = runActionDenial("reject", run.status);
      if (denial) throw new NonRetryableError(`${denial.code}: ${denial.message}`);
      assertRunStatusTransition(run.status, "failed");
      // Delta review: the locked row is the authority for tenant and month, never the payload.
      const unwound = await unwindRunComputationTx(tx as unknown as typeof db, { id: run.id, tenantId: run.tenantId, month: run.month });
      await repo.updateRun(tx, p.id, {
        status: "failed", lastError: `sent back by a payroll admin: ${p.reason}`.slice(0, 2000), updatedBy: msg.actorId,
      });
      await auditUnwind(tx, msg, "reject", run.id, { reason: p.reason, fromStatus: run.status }, unwound);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "payroll_run", p.id));
  });

  // DEF-51: abandon a draft or failed run (-> cancelled, terminal). Payroll
  // admin, mandatory reason, maker-checker neutral. Nothing was posted for a
  // draft/failed run (a failed pass was unwound), so there is nothing to undo;
  // cancelled runs are already ignored by the period-duplicate guard and the
  // statutory readers (failed/cancelled).
  queue.subscribe(COMMANDS.runCancel, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; cancelledBy: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const run = await repo.findRunByIdForUpdateTx(tx, p.id);
      if (!run) throw new Error(`payroll run ${p.id} not found`);
      if (run.status === "cancelled") return; // duplicate
      const denial = runActionDenial("cancel", run.status);
      if (denial) throw new NonRetryableError(`${denial.code}: ${denial.message}`);
      assertRunStatusTransition(run.status, "cancelled");
      await repo.updateRun(tx, p.id, {
        status: "cancelled", lastError: `cancelled by a payroll admin: ${p.reason}`.slice(0, 2000), updatedBy: msg.actorId,
      });
      await audit(tx, msg, "cancel", "payroll_run", p.id, { reason: p.reason, fromStatus: run.status });
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "payroll_run", p.id));
  });

  // UAT L2-N3 review: stuck-run recovery (processing -> failed) once the run has
  // not been written for PAYROLL_STUCK_RUN_HOURS. A pass in flight holds this
  // row lock until it commits, so this waits for it and then refuses (the run is
  // computed by then); a pass that wakes up later sees "failed" and skips.
  queue.subscribe(COMMANDS.runFailStuck, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const run = await repo.findRunByIdForUpdateTx(tx, p.id);
      if (!run) throw new Error(`payroll run ${p.id} not found`);
      if (run.status === "failed") return; // duplicate
      const denial = runActionDenial("failStuck", run.status, { updatedAt: run.updatedAt, now: new Date(), hours: stuckRunHours() });
      if (denial) throw new NonRetryableError(`${denial.code}: ${denial.message}`);
      assertRunStatusTransition(run.status, "failed");
      // A pass commits in one transaction, so a stuck run has nothing to undo;
      // unwound anyway (no-op) so the counts are on the audit record.
      const unwound = await unwindRunComputationTx(tx as unknown as typeof db, { id: run.id, tenantId: run.tenantId, month: run.month });
      await repo.updateRun(tx, p.id, {
        status: "failed", lastError: `marked failed after being stuck in processing: ${p.reason}`.slice(0, 2000), updatedBy: msg.actorId,
      });
      await auditUnwind(tx, msg, "fail_stuck", run.id, { reason: p.reason, lastUpdatedAt: run.updatedAt.toISOString() }, unwound);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "payroll_run", p.id));
  });

  // ─── CQRS lift (quality-payroll-95) ───────────────────────────────────────
  // routes.ts (ddos/pensioners) and world-class-routes.ts (arrears/bonus/
  // reimbursements) used to write synchronously in the request path. These
  // consumers now persist those writes, idempotently (markProcessed), and
  // fire the paired *ed event — mirrors works-service #354's masters/billing
  // CQRS lift.

  queue.subscribe(COMMANDS.ddoUpsert, async (msg) => {
    const p = msg.payload as { tenantId: string; ddoCode: string; name: string; departmentIds?: string[]; reason?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.execute(sql`
        INSERT INTO payroll.payroll_ddos (tenant_id, ddo_code, name)
        VALUES (${p.tenantId}::uuid, ${p.ddoCode}, ${p.name})
        ON CONFLICT (tenant_id, ddo_code) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()
      `);
      // GAP-PAYROLL-DDOS-02: an explicit departmentIds list WITH a reason
      // REPLACES this DDO's mapping (the new UI always sends a reason and
      // shows the diff). Without a reason -- older clients / API callers that
      // sent `departmentIds: []` meaning "nothing to add" -- the historical
      // add-only behaviour is kept, so they can never silently unmap every
      // department. The before/after sets go on the audit event.
      let before: string[] | null = null;
      if (p.departmentIds !== undefined && p.reason) {
        const existing = (await tx.execute(sql`
          SELECT department_id::text AS department_id FROM payroll.payroll_ddo_departments
          WHERE tenant_id = ${p.tenantId}::uuid AND ddo_code = ${p.ddoCode}
        `)) as unknown as Array<{ department_id: string }>;
        before = existing.map((r) => r.department_id);
        const keep = new Set(p.departmentIds);
        for (const deptId of before.filter((id) => !keep.has(id))) {
          await tx.execute(sql`
            DELETE FROM payroll.payroll_ddo_departments
            WHERE tenant_id = ${p.tenantId}::uuid AND ddo_code = ${p.ddoCode} AND department_id = ${deptId}::uuid
          `);
        }
      }
      for (const deptId of p.departmentIds ?? []) {
        await tx.execute(sql`
          INSERT INTO payroll.payroll_ddo_departments (tenant_id, department_id, ddo_code)
          VALUES (${p.tenantId}::uuid, ${deptId}::uuid, ${p.ddoCode})
          ON CONFLICT (tenant_id, department_id) DO UPDATE SET ddo_code = EXCLUDED.ddo_code
        `);
      }
      await enqueue(tx, {
        topic: EVENTS.ddoUpserted, eventType: EVENTS.ddoUpserted,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { ddoCode: p.ddoCode, name: p.name },
      });
      await audit(tx, msg, "upsert", "payroll_ddo", p.ddoCode, {
        ...(before !== null ? { oldValue: { departmentIds: before } } : {}),
        newValue: { name: p.name, ...(p.departmentIds !== undefined ? { departmentIds: p.departmentIds } : {}) },
        ...(p.reason ? { reason: p.reason } : {}),
      });
    });
  });

  queue.subscribe(COMMANDS.pensionerCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; ppoNo: string; fullName: string; dateOfBirth: string;
      basicPensionMinor: string; commutedPensionMinor?: string; commutationDate: string | null;
      medicalAllowanceMinor?: string; ddoCode: string | null;
      bankAccountNo: string | null; bankIfsc: string | null; pan: string | null; taxRegime: "old" | "new";
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // SEC-P1-06: insert via the Drizzle table so the encryptedText transform
      // on bank_account_no / bank_ifsc / pan applies — matches the guarantee
      // the previous synchronous handler in routes.ts made (never store this
      // PII in plaintext).
      await tx.insert(payrollPensioners).values({
        id: p.id,
        tenantId: p.tenantId,
        ppoNo: p.ppoNo,
        fullName: p.fullName,
        dateOfBirth: p.dateOfBirth,
        basicPensionMinor: BigInt(p.basicPensionMinor),
        commutedPensionMinor: BigInt(p.commutedPensionMinor ?? "0"),
        commutationDate: p.commutationDate ?? null,
        medicalAllowanceMinor: BigInt(p.medicalAllowanceMinor ?? "0"),
        ddoCode: p.ddoCode ?? null,
        bankAccountNo: p.bankAccountNo ?? null,
        bankIfsc: p.bankIfsc ?? null,
        pan: p.pan ?? null,
        taxRegime: p.taxRegime,
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      }).onConflictDoNothing();
      await enqueue(tx, {
        topic: EVENTS.pensionerCreated, eventType: EVENTS.pensionerCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, ppoNo: p.ppoNo },
      });
      await audit(tx, msg, "create", "payroll_pensioner", p.id);
    });
  });

  queue.subscribe(COMMANDS.arrearCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeId: string; componentCode: string;
      fromPeriod: string; toPeriod: string; oldAmountMinor: number; newAmountMinor: number;
      reason?: string | null;
    };
    const diff = p.newAmountMinor - p.oldAmountMinor;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.execute(sql`
        INSERT INTO payroll.payroll_arrears
          (id, tenant_id, employee_id, component_code, from_period, to_period,
           old_amount_minor, new_amount_minor, difference_minor, reason, created_by)
        VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${p.employeeId}::uuid, ${p.componentCode},
          ${p.fromPeriod}, ${p.toPeriod}, ${p.oldAmountMinor}, ${p.newAmountMinor}, ${diff},
          ${p.reason ?? null}, ${msg.actorId}::uuid)
        ON CONFLICT (id) DO NOTHING
      `);
      await enqueue(tx, {
        topic: EVENTS.arrearCreated, eventType: EVENTS.arrearCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, employeeId: p.employeeId, differenceMinor: diff },
      });
      await audit(tx, msg, "create", "payroll_arrear", p.id);
    });
  });

  queue.subscribe(COMMANDS.bonusCompute, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; employeeId: string; fy: string; basicMinor: number; bonusPct: number; wageCeilingMinor?: string | null; overrideReason?: string; hrmsBasicMinor?: string | null };
    // bonusPct scaled to basis points to avoid IEEE 754 error (e.g. 8.33 -> 833n bps)
    const bonusPctBps = BigInt(Math.round(p.bonusPct * 100));
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // GAP-PAYROLL-BONUS-02: with a tenant Payment-of-Bonus-Act rule the bonus
      // is computed on wages capped at the calculation ceiling (s.12), which
      // the command carries (resolved when it was accepted). No ceiling => the
      // legacy basic * pct, unchanged.
      const ceiling = p.wageCeilingMinor != null ? BigInt(p.wageCeilingMinor) : null;
      const bonusWages = ceiling != null && BigInt(p.basicMinor) > ceiling ? ceiling : BigInt(p.basicMinor);
      const bonusAmountMinor = Number((bonusWages * bonusPctBps + 5000n) / 10000n);
      await tx.execute(sql`
        INSERT INTO payroll.payroll_bonus (id, tenant_id, employee_id, fy, basic_minor, bonus_pct, bonus_amount_minor)
        VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${p.employeeId}::uuid, ${p.fy}, ${p.basicMinor}, ${p.bonusPct}, ${bonusAmountMinor})
        ON CONFLICT (id) DO NOTHING
      `);
      await enqueue(tx, {
        topic: EVENTS.bonusComputed, eventType: EVENTS.bonusComputed,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, employeeId: p.employeeId, bonusAmountMinor },
      });
      const auditExtra = {
        ...(bonusWages !== BigInt(p.basicMinor) ? { wageCeilingApplied: true, wagesMinor: bonusWages.toString() } : {}),
        ...(p.overrideReason ? { basicOverrideReason: p.overrideReason, hrmsBasicMinor: p.hrmsBasicMinor ?? null, submittedBasicMinor: String(p.basicMinor) } : {}),
      };
      await audit(tx, msg, "compute", "payroll_bonus", p.id, Object.keys(auditExtra).length > 0 ? auditExtra : undefined);
    });
  });

  queue.subscribe(COMMANDS.reimbursementCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeId: string; category: string; amountMinor: number;
      billDate?: string | null; billRef?: string | null; period: string;
      attachmentKeys?: string[]; selfDeclaration?: boolean; receiptPolicyVersion?: number; selfDeclaredOnBehalf?: boolean;
    };
    await db.transaction(async (tx) => {
      // The envelope is authoritative for the tenant; a payload naming another tenant is refused.
      if (p.tenantId !== msg.tenantId) throw new NonRetryableError(`TENANT_MISMATCH: reimbursement ${p.id} rejected`);
      if (!(await markProcessed(tx, msg.messageId))) return;
      const keys = p.attachmentKeys ?? [];
      // Receipt policy: an accepted claim is processed under the rule version the API stamped when it
      // accepted it (a later policy change must not dead-letter it). A stamp naming a version that does
      // not exist, or that was superseded long ago, is refused. An unstamped command (published without
      // the route) is checked against the policy as it stands now.
      let policy: Awaited<ReturnType<typeof loadReceiptPolicyTx>>;
      let policyVersion: number;
      if (typeof p.receiptPolicyVersion === "number") {
        const stamped = await loadStampedPolicyTx(tx as never, msg.tenantId, p.receiptPolicyVersion);
        if (!stamped.ok) throw new NonRetryableError(`RECEIPT_POLICY_VERSION_${stamped.reason.toUpperCase()}: reimbursement ${p.id} rejected`);
        policy = stamped.policy;
        policyVersion = stamped.version;
      } else {
        policy = await loadReceiptPolicyTx(tx as never, msg.tenantId);
        policyVersion = await currentPolicyVersionTx(tx as never, msg.tenantId);
      }
      // Re-asserted here because the command can be published without the route
      // (GAP-PAYROLL-REIMBURSEMENTS-03): a new claim in a receipt-required
      // category needs a receipt, and every key must be one this tenant issued
      // to the submitter. Dead-lettered, nothing inserted.
      const violation = receiptRuleViolation(msg.tenantId, msg.actorId, p.category, keys, { policy, amountMinor: p.amountMinor, selfDeclared: p.selfDeclaration === true });
      if (violation) throw new NonRetryableError(`${violation}: reimbursement ${p.id} rejected`);
      const decision = evaluateReceiptRule(policy, p.category, p.amountMinor, keys.length, p.selfDeclaration === true);
      const basis = decision.ok ? decision.basis : "not_required";
      const declared = basis === "self_declaration";
      await tx.execute(sql`
        INSERT INTO payroll.payroll_reimbursements
          (id, tenant_id, employee_id, category, amount_minor, bill_date, bill_ref, period, created_by, attachment_keys,
           receipt_basis, self_declared_by, self_declared_at, receipt_policy_version, self_declared_on_behalf)
        VALUES (${p.id}::uuid, ${msg.tenantId}::uuid, ${p.employeeId}::uuid, ${p.category}, ${p.amountMinor},
          ${p.billDate ?? null}::date, ${p.billRef ?? null}, ${p.period}, ${msg.actorId}::uuid,
          ${sql`ARRAY[${keys.length ? sql.join(keys.map((k) => sql`${k}`), sql`, `) : sql``}]::text[]`},
          ${basis}, ${declared ? msg.actorId : null}::uuid, ${declared ? sql`NOW()` : null},
          ${policyVersion}, ${declared && p.selfDeclaredOnBehalf === true})
        ON CONFLICT (id) DO NOTHING
      `);
      await enqueue(tx, {
        topic: EVENTS.reimbursementCreated, eventType: EVENTS.reimbursementCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, employeeId: p.employeeId, amountMinor: p.amountMinor },
      });
      await audit(tx, msg, "create", "payroll_reimbursement", p.id, {
        receiptBasis: basis,
        receiptPolicyVersion: policyVersion,
        ...(declared ? { selfDeclaredBy: msg.actorId, selfDeclaredFor: p.employeeId, selfDeclaredOnBehalf: p.selfDeclaredOnBehalf === true } : {}),
        receiptRule: describeReceiptRule(decision.rule),
      });
    });
  });

  // GAP-PAYROLL-REIMBURSEMENTS-02: approve/reject. Conditional on
  // status='submitted' so a racing second decision (or a redelivery that
  // slipped past markProcessed) changes nothing; only an actual transition
  // is audited. approved_by is set for approvals only -- rejections keep it
  // NULL so the column's meaning stays literal; the rejecting actor and the
  // reason live in the audit record.
  queue.subscribe(COMMANDS.reimbursementDecide, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; decision: "approved" | "rejected"; reason?: string | null };
    if (p.decision !== "approved" && p.decision !== "rejected") return;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const updated = (await tx.execute(sql`
        UPDATE payroll.payroll_reimbursements
           SET status = ${p.decision},
               approved_by = ${p.decision === "approved" ? msg.actorId : null}::uuid
         WHERE id = ${p.id}::uuid AND tenant_id = ${p.tenantId}::uuid AND status = 'submitted'
        RETURNING id
      `)) as unknown as Array<{ id: string }>;
      if (updated.length === 0) return;
      await audit(tx, msg, p.decision === "approved" ? "approve" : "reject", "payroll_reimbursement", p.id, {
        newValue: { status: p.decision },
        ...(p.reason ? { reason: p.reason } : {}),
      });
    });
  });

  // ─── CQRS lift T1-03 (payroll/gap-routes.ts) ─────────────────────────────
  // Idempotent consumers for the 8 gap-routes.ts mutations that were doing
  // db.execute() INSERT/UPDATE in the HTTP handler. Each opens a tx, calls
  // markProcessed (idempotency key = messageId), applies the write, and
  // enqueues the paired *ed event to the outbox.

  queue.subscribe(COMMANDS.correctionCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeId: string; component: string;
      effectiveFrom: string; oldValueMinor: number; newValueMinor: number;
      arrearsMinor: string; affectedPeriods: number; reason?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.execute(sql`
        INSERT INTO payroll.salary_corrections
          (id, tenant_id, employee_id, component, effective_from, old_value_minor,
           new_value_minor, arrears_minor, affected_periods, reason, status, created_by)
        VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${p.employeeId}::uuid,
          ${p.component}, ${p.effectiveFrom}::date,
          ${p.oldValueMinor.toString()}::bigint, ${p.newValueMinor.toString()}::bigint,
          ${p.arrearsMinor}::bigint, ${p.affectedPeriods},
          ${p.reason ?? null}, 'pending', ${msg.actorId}::uuid)
        ON CONFLICT (id) DO NOTHING
      `);
      await enqueue(tx, {
        topic: EVENTS.correctionCreated, eventType: EVENTS.correctionCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, employeeId: p.employeeId, arrearsMinor: p.arrearsMinor },
      });
      await audit(tx, msg, "create", "payroll_correction", p.id);
    });
  });

  // GAP-PAYROLL-CORRECTIONS-01: checker decision. The conditional UPDATE
  // re-asserts the route's pre-checks (still pending, decider != creator) so a
  // race between two deciders, or a replay, can never flip a decided row or
  // let the maker decide their own correction. Zero rows updated => no-op,
  // no event, no audit (the route already answered 403/409 to the losers it
  // could see).
  queue.subscribe(COMMANDS.correctionDecide, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; decision: "approved" | "rejected"; note?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const updated = (await tx.execute(sql`
        UPDATE payroll.salary_corrections
           SET status = ${p.decision},
               decided_by = ${msg.actorId}::uuid,
               decided_at = NOW(),
               decision_note = ${p.note ?? null}
         WHERE id = ${p.id}::uuid AND tenant_id = ${p.tenantId}::uuid
           AND status = 'pending' AND created_by <> ${msg.actorId}::uuid
        RETURNING id, employee_id
      `)) as unknown as Array<{ id: string; employee_id: string }>;
      if (updated.length === 0) return;
      await enqueue(tx, {
        topic: EVENTS.correctionDecided, eventType: EVENTS.correctionDecided,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, employeeId: updated[0]!.employee_id, decision: p.decision },
      });
      await audit(tx, msg, p.decision === "approved" ? "approve" : "reject", "payroll_correction", p.id);
    });
  });

  queue.subscribe(COMMANDS.payGroupCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; name: string;
      frequency: string; payDayOfMonth: number; timezone: string;
      payWeekday?: number | null; payLastDay?: boolean; payWeekParity?: number | null;
      ddoCode?: string | null; billType?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.execute(sql`
        INSERT INTO payroll.pay_groups
          (id, tenant_id, name, frequency, pay_day_of_month, timezone, pay_weekday, pay_last_day, pay_week_parity,
           ddo_code, bill_type, created_by, updated_by)
        VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${p.name}, ${p.frequency},
          ${p.payDayOfMonth}, ${p.timezone}, ${p.payWeekday ?? null}, ${p.payLastDay ?? false}, ${p.payWeekParity ?? null},
          ${p.ddoCode ?? null}, ${p.billType ?? "other"}, ${msg.actorId}::uuid, ${msg.actorId}::uuid)
        ON CONFLICT (id) DO NOTHING
      `);
      await enqueue(tx, {
        topic: EVENTS.payGroupCreated, eventType: EVENTS.payGroupCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, name: p.name, frequency: p.frequency },
      });
      await audit(tx, msg, "create", "payroll_pay_group", p.id);
    });
  });

  queue.subscribe(COMMANDS.flexPlanCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; name: string; fy: string;
      totalBudgetMinor: number;
      components: Array<{ name: string; maxMinor: number; taxExempt: boolean }>;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.execute(sql`
        INSERT INTO payroll.flex_benefit_plans
          (id, tenant_id, name, fy, total_budget_minor, components, created_by)
        VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${p.name}, ${p.fy},
          ${p.totalBudgetMinor.toString()}::bigint, ${JSON.stringify(p.components)}::jsonb,
          ${msg.actorId}::uuid)
        ON CONFLICT (id) DO NOTHING
      `);
      await enqueue(tx, {
        topic: EVENTS.flexPlanCreated, eventType: EVENTS.flexPlanCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, name: p.name, fy: p.fy },
      });
      await audit(tx, msg, "create", "payroll_flex_plan", p.id);
    });
  });

  queue.subscribe(COMMANDS.flexElectionUpsert, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeId?: string; planId: string; fy: string;
      elections: Array<{ component: string; electedMinor: number }>;
      totalElectedMinor: number;
    };
    // employee_id is the hrms employee id the route resolved (schemaVersion
    // 1.1+). Only a legacy 1.0 command (enqueued by a pre-fix build) may lack
    // it: it falls back to the old behaviour (actorId) so the message is not
    // lost, and flex-election-backfill.ts repairs the row afterwards. Any
    // other message without employeeId is malformed -- rejected, not guessed.
    let employeeId = p.employeeId;
    if (!employeeId) {
      if (msg.schemaVersion !== "1.0") {
        throw new NonRetryableError(`FLEX_ELECTION_EMPLOYEE_MISSING: flexElectionUpsert ${msg.messageId} (schemaVersion ${msg.schemaVersion}) carries no employeeId`);
      }
      // No PII: ids of the message/election/tenant only, never the actor.
      log.warn({ messageId: msg.messageId, tenantId: msg.tenantId, electionId: p.id },
        "legacy 1.0 flexElectionUpsert without employeeId: stored under actorId; run flex-election-backfill");
      employeeId = msg.actorId;
    }
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.execute(sql`
        INSERT INTO payroll.flex_benefit_elections
          (id, tenant_id, employee_id, plan_id, fy, elections, total_elected_minor, created_by)
        VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${employeeId}::uuid, ${p.planId}::uuid,
          ${p.fy}, ${JSON.stringify(p.elections)}::jsonb,
          ${p.totalElectedMinor.toString()}::bigint, ${msg.actorId}::uuid)
        ON CONFLICT (tenant_id, employee_id, plan_id, fy)
        DO UPDATE SET elections = EXCLUDED.elections,
          total_elected_minor = EXCLUDED.total_elected_minor,
          -- GAP-PAYROLL-FLEX-BENEFITS-05: a changed election is a new
          -- submission: it goes back to the approver and the maker is the
          -- latest submitter (the maker-checker comparison key).
          status = 'submitted', created_by = EXCLUDED.created_by,
          reviewed_by = NULL, reviewed_at = NULL, review_reason = NULL
      `);
      await enqueue(tx, {
        topic: EVENTS.flexElectionUpserted, eventType: EVENTS.flexElectionUpserted,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, planId: p.planId, fy: p.fy },
      });
      await audit(tx, msg, "upsert", "payroll_flex_election", p.id);
    });
  });

  // GAP-PAYROLL-FLEX-BENEFITS-05: approve / reject a submitted election. One
  // conditional UPDATE re-asserts status='submitted' and, when the tenant's
  // flex_election_maker_checker switch is on (default), reviewer != maker, so
  // two racing reviewers (or a replay) can never decide twice and the maker
  // can never approve their own submission. Zero rows => no-op, no audit.
  queue.subscribe(COMMANDS.flexElectionDecide, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; decision: "approved" | "rejected"; etag?: string; reason?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const updated = (await tx.execute(sql`
        UPDATE payroll.flex_benefit_elections e
           SET status = ${p.decision}, reviewed_by = ${msg.actorId}::uuid,
               reviewed_at = NOW(), review_reason = ${p.reason ?? null}
         WHERE e.id = ${p.id}::uuid AND e.tenant_id = ${p.tenantId}::uuid
           AND e.status = 'submitted'
           -- the reviewer approved/rejected exactly what they saw: an election edited since is left alone
           AND md5(e.elections::text || e.total_elected_minor::text) = ${p.etag ?? ""}
           AND (
             e.created_by <> ${msg.actorId}::uuid
             OR NOT COALESCE((SELECT s.flex_election_maker_checker
                                FROM payroll.payroll_settings s
                               WHERE s.tenant_id = e.tenant_id), TRUE)
           )
        RETURNING e.id, e.employee_id, e.plan_id, e.fy
      `)) as unknown as Array<{ id: string; employee_id: string; plan_id: string; fy: string }>;
      if (updated.length === 0) return;
      await enqueue(tx, {
        topic: EVENTS.flexElectionDecided, eventType: EVENTS.flexElectionDecided,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, employeeId: updated[0]!.employee_id, planId: updated[0]!.plan_id, fy: updated[0]!.fy, decision: p.decision },
      });
      await audit(tx, msg, p.decision === "approved" ? "approve" : "reject", "payroll_flex_election", p.id, {
        reason: p.reason ?? null, decision: p.decision,
      });
    });
  });

  queue.subscribe(COMMANDS.costingRuleUpsert, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeGroup: string;
      costCenterId: string; splitPct: number;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // GAP-PAYROLL-COSTING-02: the authoritative "group splits never exceed
      // 100%" gate. Serialised per group so two concurrent saves cannot both
      // pass; a rejected save changes nothing and leaves a failed audit event.
      await lockCostingGroup(tx, p.tenantId, p.employeeGroup);
      const otherHundredths = await otherActiveSplitHundredths(tx, p.tenantId, p.employeeGroup, { costCenterId: p.costCenterId });
      if (exceedsCap(otherHundredths, p.splitPct)) {
        await enqueue(tx, {
          topic: AUDIT, eventType: AUDIT,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            service: "payroll", action: "upsert", resourceType: "payroll_costing_rule", resourceId: p.id, outcome: "failure",
            detail: { code: "COSTING_SPLIT_EXCEEDS_100", employeeGroup: p.employeeGroup, otherHundredths, requestedSplitPct: p.splitPct },
          },
        });
        return;
      }
      await tx.execute(sql`
        INSERT INTO payroll.costing_rules
          (id, tenant_id, employee_group, cost_center_id, split_pct, created_by)
        VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${p.employeeGroup},
          ${p.costCenterId}::uuid, ${p.splitPct}, ${msg.actorId}::uuid)
        ON CONFLICT (tenant_id, employee_group, cost_center_id)
        DO UPDATE SET split_pct = EXCLUDED.split_pct, status = 'active'
      `);
      await enqueue(tx, {
        topic: EVENTS.costingRuleUpserted, eventType: EVENTS.costingRuleUpserted,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, employeeGroup: p.employeeGroup, costCenterId: p.costCenterId },
      });
      await audit(tx, msg, "upsert", "payroll_costing_rule", p.id);
    });
  });

  queue.subscribe(COMMANDS.offCycleCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; runType: "bonus" | "incentive" | "adhoc";
      period: string; description?: string; totalAmountMinor: string;
      items: Array<{ employeeId: string; amountMinor: number }>;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.execute(sql`
        INSERT INTO payroll.off_cycle_runs
          (id, tenant_id, run_type, period, description, total_amount_minor, created_by)
        VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${p.runType}, ${p.period},
          ${p.description ?? null}, ${p.totalAmountMinor}::bigint, ${msg.actorId}::uuid)
        ON CONFLICT (id) DO NOTHING
      `);
      for (const item of p.items) {
        await tx.execute(sql`
          INSERT INTO payroll.off_cycle_items
            (tenant_id, off_cycle_run_id, employee_id, amount_minor)
          VALUES (${p.tenantId}::uuid, ${p.id}::uuid, ${item.employeeId}::uuid,
            ${item.amountMinor.toString()}::bigint)
        `);
      }
      await enqueue(tx, {
        topic: EVENTS.offCycleCreated, eventType: EVENTS.offCycleCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, runType: p.runType, period: p.period, itemCount: p.items.length },
      });
      await audit(tx, msg, "create", "payroll_off_cycle_run", p.id);
    });
  });

  // Off-cycle process: consumer is the single source of truth for the TDS (marginal s.192) / net split.
  queue.subscribe(COMMANDS.offCycleProcess, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // GAP-PAYROLL-OFF-CYCLE-01: re-assert the route's maker-checker and
      // draft-only guards under a row lock, so a replayed or racing command
      // can never process a run twice or let its creator process it.
      const runRows = (await tx.execute(sql`
        SELECT status, created_by, period FROM payroll.off_cycle_runs
        WHERE id = ${p.id}::uuid AND tenant_id = ${p.tenantId}::uuid
        FOR UPDATE
      `)) as unknown as Array<{ status: string; created_by: string; period: string }>;
      const run = runRows[0];
      if (!run || run.status !== "draft" || run.created_by === msg.actorId) return;
      const items = (await tx.execute(sql`
        SELECT id, employee_id, amount_minor FROM payroll.off_cycle_items
        WHERE off_cycle_run_id = ${p.id}::uuid AND tenant_id = ${p.tenantId}::uuid
      `)) as unknown as Array<{ id: string; employee_id: string; amount_minor: string }>;
      let totalTax = 0n; let totalNet = 0n;
      // UAT: TDS is the employee's marginal s.192 tax on the payment (same slab /
      // regime / std-deduction engine as the regular run), not a flat 30%.
      const period = run.period && /^\d{4}-\d{2}$/.test(run.period) ? run.period : new Date().toISOString().slice(0, 7);
      const ocFyStart = Number(period.slice(5, 7)) >= 4 ? Number(period.slice(0, 4)) : Number(period.slice(0, 4)) - 1;
      const ocFyStr = `${ocFyStart}-${String((ocFyStart + 1) % 100).padStart(2, "0")}`;
      const ocIds = [...new Set(items.map((it) => it.employee_id))];
      const ocDecl = await resolveDeclarationsTx(tx as unknown as typeof db, p.tenantId, ocIds, ocFyStr, `${period}-01`);
      const ocPaid = await resolveFyPaidToDateTx(tx as unknown as typeof db, p.tenantId, ocIds, ocFyStart, nextMonthOf(period));
      const ocMonthIdx = (Number(period.slice(5, 7)) - 4 + 12) % 12;
      for (const item of items) {
        const amt = BigInt(item.amount_minor);
        const paid = ocPaid.get(item.employee_id) ?? { grossMinor: 0n, months: 0, recordedMonths: [] as string[] };
        const tax = offCycleTdsMinor({
          amountMinor: amt, regime: ocDecl.get(item.employee_id)?.regime ?? "new", fyStartYear: ocFyStart, tenantId: p.tenantId,
          paidGrossMinor: paid.grossMinor, paidMonths: paid.months,
          // months after the period, plus the period itself when its regular pay is not yet recorded
          monthsRemaining: 11 - ocMonthIdx + (paid.recordedMonths.includes(period) ? 0 : 1),
        });
        const net = amt - tax;
        totalTax += tax; totalNet += net;
        await tx.execute(sql`
          UPDATE payroll.off_cycle_items
             SET tax_minor = ${tax.toString()}::bigint,
                 net_minor = ${net.toString()}::bigint,
                 status = 'processed'
           WHERE id = ${item.id}::uuid AND tenant_id = ${p.tenantId}::uuid
        `);
      }
      await tx.execute(sql`
        UPDATE payroll.off_cycle_runs
           SET total_tax_minor = ${totalTax.toString()}::bigint,
               total_net_minor = ${totalNet.toString()}::bigint,
               status = 'processed',
               updated_at = NOW()
         WHERE id = ${p.id}::uuid AND tenant_id = ${p.tenantId}::uuid
      `);
      await enqueue(tx, {
        topic: EVENTS.offCycleProcessed, eventType: EVENTS.offCycleProcessed,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, totalTaxMinor: totalTax.toString(), totalNetMinor: totalNet.toString() },
      });
      await audit(tx, msg, "process", "payroll_off_cycle_run", p.id, p.reason ? { reason: p.reason } : undefined);
    });
  });

  queue.subscribe(COMMANDS.stateRulesUpsert, async (msg) => {
    const p = msg.payload as {
      tenantId: string; stateCode: string;
      ptSlabs?: Array<{ fromMinor: number; toMinor: number; taxMinor: number }>;
      lwfEmployee?: number; lwfEmployer?: number;
      lwfFrequency?: "monthly" | "quarterly" | "half_yearly" | "yearly";
      effectiveFrom?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      let lwfChange: { oldValue: Record<string, string> | null; newValue: Record<string, string> | null } | undefined;
      // GAP-PAYROLL-STATUTORY-PT-04: PT slabs are effective-dated versions written by
      // pt-versions-consumer.ts. A command still in flight from before versioning that
      // carries ptSlabs is NOT applied here -- slabs are no longer overwritten in place.
      if (p.lwfEmployee != null || p.lwfEmployer != null || p.lwfFrequency != null) {
        // GAP-PAYROLL-STATUTORY-LWF-02: an omitted field keeps its stored
        // value (COALESCE against the existing row) instead of being reset —
        // previously a POST without lwfEmployer zeroed it, and frequency could
        // not be set at all. A brand-new row falls back to the column
        // defaults (0 / 'half_yearly').
        const emp = p.lwfEmployee != null ? p.lwfEmployee.toString() : null;
        const er = p.lwfEmployer != null ? p.lwfEmployer.toString() : null;
        const freq = p.lwfFrequency ?? null;
        // GAP-PAYROLL-STATUTORY-LWF-01: a statutory-rate change is audited with what it
        // changed FROM and TO. One statement, one snapshot: `prev` reads (and locks) the
        // stored row, `up` is the unchanged upsert and RETURNs the stored result, so the
        // before/after pair is exact even for a COALESCEd (partial) update. A first-ever
        // row has no `prev` -> oldValue null. Amounts are paise strings.
        const changed = (await tx.execute(sql`
          WITH prev AS (
            SELECT employee_contrib_minor::text AS "lwfEmployeeMinor",
                   employer_contrib_minor::text AS "lwfEmployerMinor",
                   frequency AS "lwfFrequency"
              FROM payroll.payroll_lwf
             WHERE tenant_id = ${p.tenantId}::uuid AND state_code = ${p.stateCode}
               FOR UPDATE
          ), up AS (
            INSERT INTO payroll.payroll_lwf
              (tenant_id, state_code, employee_contrib_minor, employer_contrib_minor, frequency)
            VALUES (${p.tenantId}::uuid, ${p.stateCode},
              COALESCE(${emp}::bigint, 0),
              COALESCE(${er}::bigint, 0),
              COALESCE(${freq}::varchar, 'half_yearly'))
            ON CONFLICT (tenant_id, state_code)
            DO UPDATE SET
              employee_contrib_minor = COALESCE(${emp}::bigint, payroll.payroll_lwf.employee_contrib_minor),
              employer_contrib_minor = COALESCE(${er}::bigint, payroll.payroll_lwf.employer_contrib_minor),
              frequency = COALESCE(${freq}::varchar, payroll.payroll_lwf.frequency)
            RETURNING employee_contrib_minor::text AS "lwfEmployeeMinor",
                      employer_contrib_minor::text AS "lwfEmployerMinor",
                      frequency AS "lwfFrequency"
          )
          SELECT (SELECT to_jsonb(prev) FROM prev) AS before,
                 (SELECT to_jsonb(up) FROM up) AS after
        `)) as unknown as Array<{ before: Record<string, string> | null; after: Record<string, string> | null }>;
        lwfChange = { oldValue: changed[0]?.before ?? null, newValue: changed[0]?.after ?? null };
      }
      await enqueue(tx, {
        topic: EVENTS.stateRulesUpserted, eventType: EVENTS.stateRulesUpserted,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { stateCode: p.stateCode },
      });
      await audit(tx, msg, "upsert", "payroll_state_rules", p.stateCode, lwfChange);
    });
  });

  // ─── F3 leftover CQRS: salary revisions / settings ─────────────────────
  // world-class-routes.ts's POST /salary-revisions and PUT /settings did a
  // synchronous db.transaction INSERT/UPSERT in the request path (added
  // later than the rest of this module's F3 conversion, marked with
  // "// ─── Gap:" comments). Same idempotent publish+consume shape as
  // arrearCreate/pensionerCreate/stateRulesUpsert above.

  queue.subscribe(COMMANDS.salaryRevisionCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeId: string; effectiveDate: string;
      oldBasicMinor: number; newBasicMinor: number; oldGrossMinor: number; newGrossMinor: number;
      revisionType: string; orderNo?: string | null; reason?: string | null; oldBasicOverrideReason?: string | null;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // GAP-PAYROLL-SALARY-REVISIONS-04: per-tenant second-approver switch
      // (payroll_settings.salary_revision_second_approver, DEFAULT ON; a
      // tenant with no settings row is ON too). ON -> the revision is
      // 'pending' (no payroll effect, no HRMS sync) until a DIFFERENT user
      // approves it; OFF -> approved immediately, exactly the legacy behaviour.
      const setting = (await tx.execute(sql`
        SELECT salary_revision_second_approver FROM payroll.payroll_settings
         WHERE tenant_id = ${p.tenantId}::uuid LIMIT 1
      `)) as unknown as Array<{ salary_revision_second_approver: boolean }>;
      const needsSecondApprover = setting[0]?.salary_revision_second_approver ?? true;
      const status = needsSecondApprover ? "pending" : "approved";
      const inserted = (await tx.execute(sql`
        INSERT INTO payroll.payroll_salary_revisions
          (id, tenant_id, employee_id, effective_date, old_basic_minor, new_basic_minor,
           old_gross_minor, new_gross_minor, revision_type, order_no, approved_by, created_by, status, created_at, old_basic_override_reason)
        VALUES
          (${p.id}::uuid, ${p.tenantId}::uuid, ${p.employeeId}::uuid,
           ${p.effectiveDate}::date, ${p.oldBasicMinor}, ${p.newBasicMinor},
           ${p.oldGrossMinor}, ${p.newGrossMinor}, ${p.revisionType},
           ${p.orderNo ?? null}, ${needsSecondApprover ? null : msg.actorId}::uuid, ${msg.actorId}::uuid, ${status}, NOW(), ${p.oldBasicOverrideReason ?? null})
        ON CONFLICT (id) DO NOTHING
        RETURNING id
      `)) as unknown as Array<{ id: string }>;
      if (inserted.length === 0) return;
      if (!needsSecondApprover) {
        await enqueue(tx, {
          topic: EVENTS.salaryRevisionCreated, eventType: EVENTS.salaryRevisionCreated,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { id: p.id, employeeId: p.employeeId, newBasicMinor: p.newBasicMinor },
        });
      }
      // GAP-PAYROLL-SALARY-REVISIONS-02: the maker's reason and the sanctioning
      // order go on the audit record (no free text lands anywhere else).
      await audit(tx, msg, "create", "payroll_salary_revision", p.id, {
        newValue: { status, ...(p.orderNo ? { orderNo: p.orderNo } : {}) },
        ...(p.reason ? { reason: p.reason } : {}),
        ...(p.oldBasicOverrideReason ? { oldBasicOverrideReason: p.oldBasicOverrideReason } : {}),
      });
    });
  });

  queue.subscribe(COMMANDS.settingsUpdate, async (msg) => {
    const p = msg.payload as {
      tenantId: string; protectedNetFloorMinor: number;
      subsistenceInitialPctBps?: number; subsistenceReviewAfterDays?: number;
      subsistenceRevisedMinPctBps?: number; subsistenceRevisedMaxPctBps?: number;
      flexElectionMakerChecker?: boolean;
      salaryRevisionSecondApprover?: boolean;
      maxDeductionShareBps?: number;
      deductionCapApplies?: boolean;
      payrollGoLiveDate?: string | null;
      epsUnrecordedPolicy?: EpsUnrecordedPolicy;
      /** M9: null clears the override (back to derived from Finance), "finance" / "export" forces the mode. */
      ledgerModeOverride?: "finance" | "export" | null;
      /** Stamped by the route: the caller holds super_admin. */
      ledgerModeSuperAdmin?: boolean;
    };
    // M9: forcing export on a tenant that HAS Finance stops its salary reaching the GL: super_admin only (the route
    // refuses it with a 403; a command that skips the route is dropped here). Outside the transaction: it may call admin-service.
    if (p.ledgerModeOverride === "export" && !p.ledgerModeSuperAdmin && (await tenantHasModule(p.tenantId, "finance"))) {
      throw new NonRetryableError("LEDGER_EXPORT_OVERRIDE_REQUIRES_SUPER_ADMIN: forcing export-only mode on a tenant that has Finance needs a super admin");
    }
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // FR 53 percentages are optional on the command: an omitted one keeps
      // the stored value (FR 53's default on the tenant's first settings row).
      // Read the current row under a lock so the merge, the CHECK-safe
      // validation and the before/after audit all see the same values.
      const prevRows = (await tx.execute(sql`
        SELECT protected_net_floor_minor::text AS floor,
               subsistence_initial_pct_bps, subsistence_review_after_days,
               subsistence_revised_min_pct_bps, subsistence_revised_max_pct_bps,
               flex_election_maker_checker,
               salary_revision_second_approver,
               max_deduction_share_bps, deduction_cap_applies, payroll_go_live_date::text AS go_live
          FROM payroll.payroll_settings WHERE tenant_id = ${p.tenantId}::uuid
         FOR UPDATE
      `)) as unknown as Array<{
        max_deduction_share_bps: number; deduction_cap_applies: boolean; go_live: string | null;
        salary_revision_second_approver: boolean;
        floor: string; subsistence_initial_pct_bps: number; subsistence_review_after_days: number;
        subsistence_revised_min_pct_bps: number; subsistence_revised_max_pct_bps: number;
        flex_election_maker_checker: boolean;
      }>;
      const prev = prevRows[0];
      const stored = prev ? {
        initialPctBps: BigInt(prev.subsistence_initial_pct_bps),
        reviewAfterDays: Number(prev.subsistence_review_after_days),
        revisedMinPctBps: BigInt(prev.subsistence_revised_min_pct_bps),
        revisedMaxPctBps: BigInt(prev.subsistence_revised_max_pct_bps),
      } : DEFAULT_SUBSISTENCE_CONFIG;
      const merged = mergeSubsistenceSettings(stored, p);
      // The route already rejects this with a 400; a command that still
      // carries an invalid merge (e.g. a concurrent update moved the other
      // bound) is dead-lettered, never retried into the DB CHECK forever.
      if (!merged.ok) throw new NonRetryableError(`payroll settings update rejected: ${merged.message}`);
      const next = merged.config;
      await tx.execute(sql`
        INSERT INTO payroll.payroll_settings (
          tenant_id, protected_net_floor_minor,
          subsistence_initial_pct_bps, subsistence_review_after_days,
          subsistence_revised_min_pct_bps, subsistence_revised_max_pct_bps,
          salary_revision_second_approver, created_at, updated_at)
        VALUES (${p.tenantId}::uuid, ${p.protectedNetFloorMinor},
          ${Number(next.initialPctBps)}, ${next.reviewAfterDays},
          ${Number(next.revisedMinPctBps)}, ${Number(next.revisedMaxPctBps)},
          COALESCE(${p.salaryRevisionSecondApprover ?? null}::boolean, TRUE),
          NOW(), NOW())
        ON CONFLICT (tenant_id) DO UPDATE
          SET protected_net_floor_minor = EXCLUDED.protected_net_floor_minor,
              subsistence_initial_pct_bps = EXCLUDED.subsistence_initial_pct_bps,
              subsistence_review_after_days = EXCLUDED.subsistence_review_after_days,
              subsistence_revised_min_pct_bps = EXCLUDED.subsistence_revised_min_pct_bps,
              subsistence_revised_max_pct_bps = EXCLUDED.subsistence_revised_max_pct_bps,
              salary_revision_second_approver = COALESCE(${p.salaryRevisionSecondApprover ?? null}::boolean, payroll.payroll_settings.salary_revision_second_approver),
              updated_at = NOW()
      `);
      // GAP-PAYROLL-FLEX-BENEFITS-05: only touched when the command carries it
      // (omitted keeps the stored value; a first row defaults to ON).
      // Delta review: advisory -> block after one cycle (only when sent).
      if (p.epsUnrecordedPolicy !== undefined) {
        await tx.execute(sql`
          UPDATE payroll.payroll_settings SET eps_unrecorded_policy = ${p.epsUnrecordedPolicy}
           WHERE tenant_id = ${p.tenantId}::uuid
        `);
      }
      if (p.flexElectionMakerChecker !== undefined) {
        await tx.execute(sql`
          UPDATE payroll.payroll_settings SET flex_election_maker_checker = ${p.flexElectionMakerChecker}
           WHERE tenant_id = ${p.tenantId}::uuid
        `);
      }
      // UAT T-PERIOD D-02b: deduction ceiling, only touched when carried.
      if (p.maxDeductionShareBps !== undefined) {
        await tx.execute(sql`
          UPDATE payroll.payroll_settings SET max_deduction_share_bps = ${p.maxDeductionShareBps}
           WHERE tenant_id = ${p.tenantId}::uuid
        `);
      }
      if (p.deductionCapApplies !== undefined) {
        await tx.execute(sql`UPDATE payroll.payroll_settings SET deduction_cap_applies = ${p.deductionCapApplies} WHERE tenant_id = ${p.tenantId}::uuid`);
      }
      if (p.payrollGoLiveDate !== undefined) {
        await tx.execute(sql`UPDATE payroll.payroll_settings SET payroll_go_live_date = ${p.payrollGoLiveDate}::date WHERE tenant_id = ${p.tenantId}::uuid`);
      }
      // M9: the ledger-mode override (null clears it). Audited as its own event with before / after so the switch is traceable.
      if (p.ledgerModeOverride !== undefined) {
        const before = (await tx.execute(sql`SELECT ledger_mode_override FROM payroll.payroll_settings WHERE tenant_id = ${p.tenantId}::uuid`)) as unknown as Array<{ ledger_mode_override: string | null }>;
        await tx.execute(sql`UPDATE payroll.payroll_settings SET ledger_mode_override = ${p.ledgerModeOverride} WHERE tenant_id = ${p.tenantId}::uuid`);
        await audit(tx, msg, "ledger_mode_changed", "payroll_settings", p.tenantId, { before: before[0]?.ledger_mode_override ?? null, after: p.ledgerModeOverride });
      }
      await enqueue(tx, {
        topic: EVENTS.settingsUpdated, eventType: EVENTS.settingsUpdated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { tenantId: p.tenantId, protectedNetFloorMinor: p.protectedNetFloorMinor },
      });
      // FR 53 review fix: the money-driving percentages must be reconstructable
      // from the audit trail, so record before/after (null before = no row yet).
      // The second-approver switch is part of the trail too; a tenant with no row
      // (or a pre-0068 row) is ON, the default.
      const priorSecondApprover = prev ? prev.salary_revision_second_approver !== false : true;
      const snapshot = (floor: string, c: typeof next, secondApprover: boolean) => ({
        protectedNetFloorMinor: floor,
        salaryRevisionSecondApprover: secondApprover,
        subsistenceInitialPctBps: Number(c.initialPctBps),
        subsistenceReviewAfterDays: c.reviewAfterDays,
        subsistenceRevisedMinPctBps: Number(c.revisedMinPctBps),
        subsistenceRevisedMaxPctBps: Number(c.revisedMaxPctBps),
      });
      await audit(tx, msg, "update", "payroll_settings", p.tenantId, {
        before: prev ? { ...snapshot(prev.floor, stored, priorSecondApprover), flexElectionMakerChecker: prev.flex_election_maker_checker, maxDeductionShareBps: Number(prev.max_deduction_share_bps), deductionCapApplies: prev.deduction_cap_applies, payrollGoLiveDate: prev.go_live } : null,
        after: {
          ...snapshot(String(p.protectedNetFloorMinor), next, p.salaryRevisionSecondApprover ?? priorSecondApprover),
          flexElectionMakerChecker: p.flexElectionMakerChecker ?? prev?.flex_election_maker_checker ?? true,
          maxDeductionShareBps: p.maxDeductionShareBps ?? (prev ? Number(prev.max_deduction_share_bps) : DEFAULT_MAX_DEDUCTION_SHARE_BPS),
          deductionCapApplies: p.deductionCapApplies ?? (prev ? prev.deduction_cap_applies : true),
          payrollGoLiveDate: p.payrollGoLiveDate !== undefined ? p.payrollGoLiveDate : (prev?.go_live ?? null),
        },
      });
    });
  });
}

async function processPayrollRun(
  msg: { tenantId: string; actorId: string; correlationId: string },
  p: { id: string; tenantId: string; month: string; structureId: string; departmentId?: string; runType?: "regular" | "supplementary" | "arrears"; ddoCode?: string | null; payGroupId?: string | null },
): Promise<void> {
  const input = await fetchPayrollInput(p.tenantId, p.month);
  const structComps = await repo.listComponentsByStructure(p.structureId, p.tenantId);
  // Multi-DDO: the departments this DDO pays (null => whole tenant, legacy).
  // FORCE-RLS fix: was called with a bare `db` (RLS-blind, see
  // resolveDdoDepartments's own doc comment); now routed through scopedRead.
  // GAP-PAYROLL-PAY-GROUPS-03: a pay-group run pays exactly the group's members
  // for the month (membership, not departments, defines the set); every other
  // run keeps the department / DDO scoping unchanged.
  const groupMembers = p.payGroupId
    ? new Set((await scopedRead((tx) => resolveMonthMembers(tx, p.tenantId, p.month, p.payGroupId!))).keys())
    : null;
  const ddoDepartments = groupMembers ? null : await scopedRead((tx) => resolveDdoDepartments(tx, p.tenantId, p.ddoCode ?? null));
  // bug-fix (silent-DA-gap): must be tenant-scoped (see resolveDaRateBps's
  // doc comment) -- the bare `db` this used to call with is RLS-blind on
  // payroll.dearness_allowance_rates and silently resolved every real,
  // configured DA rate to 0n, dropping DA from gross entirely.
  const daRateBps = await scopedRead(async (tx) => { await lockDaRates(tx, p.tenantId, "shared"); return resolveDaRateBps(tx, p.tenantId, p.month); });
  // H14 FIX: PT slabs are now resolved per-employee (by state_code) inside the loop.
  // A tenant-level fallback is kept for employees without a state_code.
  // FORCE-RLS fix: resolvePtSlabs already took `tx: typeof db` correctly --
  // only this call site was wrong, passing the bare pooled `db` (RLS-blind
  // on payroll.payroll_professional_tax) instead of routing through
  // scopedRead. Sibling in-loop call (further below) was already correct.
  const ptAsOf = periodEndOf(p.month);
  // Every state with a PT version in force on the period end. The tenant-wide fallback (employees with no
  // recorded state) is these slabs merged, exactly what resolvePtSlabs(tx, tenant, undefined, asOf) returns.
  const ptInForceAllStates = await scopedRead((tx) => slabsInForce(tx, p.tenantId, ptAsOf));
  const ptSlabsFallback = [...ptInForceAllStates.values()].flat().sort((x, y) => (x.from < y.from ? -1 : x.from > y.from ? 1 : 0));
  const ptMultiState = ptInForceAllStates.size > 1;
  // FORCE-RLS fix: was called with a bare `db` (RLS-blind, see
  // resolveProtectedNetFloorMinor's own doc comment); now routed through scopedRead.
  const protectedNetFloorMinor = await scopedRead((tx) => resolveProtectedNetFloorMinor(tx, p.tenantId));
  // UAT T-PERIOD D-02b / PR #2459 review: deduction ceiling (Code on Wages
  // s.18(2), unless the tenant disapplies it) and the payroll go-live date.
  const tdsSettings = await scopedRead((tx) => resolvePayrollTdsSettings(tx, p.tenantId));
  const maxDeductionShareBps = effectiveDeductionShareBps(tdsSettings);
  // DOM-008: effective-dated PF/ESI/80C/80D config, resolved once per run
  // (tenantId + month are constant across every employee in this run).
  // FORCE-RLS fix: resolveRunStatutoryConfig already took `tx: typeof db`
  // correctly -- only this call site was wrong, passing the bare pooled `db`
  // (RLS-blind on statutory.statutory_config). The silent fallback here was
  // DEFAULT_STATUTORY_CONFIG in place of the tenant's real, configured
  // override (see resolveStatutoryConfig in domain.ts) -- same "empty read
  // treated as legitimate" shape, just a substituted default instead of an
  // outright empty result.
  const statutoryConfig = await scopedRead((tx) => resolveRunStatutoryConfig(tx, p.tenantId, p.month));
  // FR 53: the tenant's subsistence-allowance percentages (FR 53 defaults when unset).
  const subsistenceConfig = await scopedRead((tx) => resolveSubsistenceConfig(tx, p.tenantId));
  // PAY-PROFILES: HRA floor + deputation-allowance rules. All rule rows for
  // the tenant are loaded once (tenant-scoped, FORCE RLS) and resolved per
  // period: the run month here, historical months for retro arrears.
  const allowanceRuleRows: AllowanceRuleRow[] = await scopedRead((tx) => loadAllowanceRuleRows(tx, p.tenantId));
  const allowanceRules = resolveAllowanceRules(allowanceRuleRows, p.tenantId, p.month);
  // B6: pension default from the tenant profile's statutory pack (NPS when profiles are off); fails closed.
  const defaultPension = await resolveTenantPensionDefault(p.tenantId);
  const hraFloorConfigured = Object.values(allowanceRules.hraFloorMinor).some((f) => f > 0n);
  // Days in the run month (LOP divisor) — 7th CPC uses actual days, not flat 30.
  const daysInMonth = BigInt(new Date(Number(p.month.slice(0, 4)), Number(p.month.slice(5, 7)), 0).getDate());
  let totalGross = 0n;
  let totalNet = 0n;

  const rawComponents: RawComponent[] = structComps.map((c) => ({
    code: c.code,
    name: c.name,
    type: c.componentType as "earning" | "deduction",
    fixedMinor: c.fixedMinor ?? null,
    pctOfBasic: c.pctOfBasic != null ? Number(c.pctOfBasic) : null,
  }));

  // M1 (idempotency/resume): a run can wedge in `processing` if slip computation
  // was interrupted (e.g. process crash after markProcessed committed). On
  // re-processing we skip employees that already have a slip for this run, so we
  // never duplicate slips/statutory rows and we resume a partially-computed run.
  // The DB also enforces UNIQUE(tenant_id, run_id, employee_id) on slips as a
  // belt-and-suspenders guard.
  // GAP-PAYROLL-REGISTER-WRITER: slips carry no department, so map every
  // employee in this run's HRMS feed (including ones a prior pass already
  // computed) to its department before the write transaction opens.
  const registerDepartments = await resolveRegisterDepartments(p.tenantId, input.employees, { runId: p.id });

  await db.transaction(async (tx) => {
    // UAT L2-N3: lock the run row for the whole computation pass and write only
    // into a run that is being (or has finished being) computed. A redelivered
    // runCreate for a run already approved or disbursed used to recompute it and
    // reset its status; approve/disburse take the same lock, so they also cannot
    // interleave with a pass in flight.
    const lockedRun = await repo.findRunByIdForUpdateTx(tx, p.id);
    if (lockedRun && !runAcceptsComputation(lockedRun.status)) {
      log.warn({ runId: p.id, status: lockedRun.status }, "payroll run computation skipped: run is no longer processing/computed");
      return;
    }
    // UAT L2-N3 review: the already-computed set is read AFTER the run lock, so
    // a pass that overlapped another one (visibility timeout exceeded) sees the
    // slips the first pass committed and skips those employees cleanly instead
    // of colliding with UNIQUE (tenant_id, run_id, employee_id).
    const alreadyComputed = new Set((await repo.listSlipsByRunTx(tx, p.id, p.tenantId)).map((s) => s.employeeId));
    // PERF-021 (Site A): compute the run's actual employee set ONCE (the
    // same filters the loop applied per-iteration before this change --
    // department/DDO scope, M1 already-computed, DIC payroll-eligibility)
    // instead of filtering inline in the loop below. This is the single
    // source of truth the batched pre-fetches below key off of: one filter
    // instead of two copies (one sizing the pre-fetch, one in the loop)
    // removes the risk of them silently drifting apart, which would show up
    // as a Map miss quietly falling back to an empty/default value for a
    // real, processed employee -- exactly the kind of bug this run cannot
    // afford. See PR description for the full per-site batching analysis.
    // UAT L2-N5: only employees in service on at least one day of the period.
    const notInService: Array<{ employee: string; reason: string }> = [];
    const gateExcluded: Array<{ employee: string; reason: string }> = [];
    const runEmployees = input.employees.filter((emp) => {
      if (p.departmentId && emp.departmentId !== p.departmentId) return false;
      // Multi-DDO: only pay employees whose department belongs to this run's DDO.
      if (ddoDepartments && !ddoDepartments.has(emp.departmentId)) return false;
      if (groupMembers && !groupMembers.has(emp.id)) return false;
      if (alreadyComputed.has(emp.id)) return false; // M1: skip already-computed employees
      // DIC engagement gate: consultants (invoice/194J), third-party (agency/194C)
      // and apprentices (stipend) are NOT paid through the salary run — their pay
      // is handled by their own flows. Skip like the department/DDO filters above.
      if (!isPayrollEligible(emp as { paymentRoute?: string; eligibleForPayroll?: boolean })) {
        // UAT: an employee in the run's scope left out by the engagement gate was dropped with no trace.
        const e = emp as { paymentRoute?: string | null; eligibleForPayroll?: boolean | null };
        if (!groupMembers || groupMembers.has(emp.id)) {
          gateExcluded.push({ employee: emp.employeeNo ?? emp.id, reason: e.eligibleForPayroll === false ? "not_eligible_for_payroll" : `payment_route_${String(e.paymentRoute ?? "").toLowerCase() || "unknown"}` });
        }
        return false;
      }
      // UAT L2-N5: joined after the period end, or left before its start: not
      // in this run at all (no slip, no claim). Was paid a slip whose whole
      // month was recovered as LOP on Basic + DA only, HRA still paid.
      const service = servicePeriodInMonth(p.month, emp.dateOfJoining, emp.dateOfLeaving);
      if (!service.inService) {
        notInService.push({ employee: emp.employeeNo ?? emp.id, reason: service.reason ?? "not_in_service" });
        return false;
      }
      return true;
    });
    const runEmployeeIds = runEmployees.map((emp) => emp.id);
    // UAT: surface every exclusion of an in-scope employee instead of leaving them out silently --
    // (a) held back by the engagement-policy gate, (b) a pay-group member the HRMS feed did not return at all
    // (inactive / wrong status / feed filtered them), so a bankable employee missing from a run is explained.
    if (gateExcluded.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "EMPLOYEES_EXCLUDED_BY_PAYMENT_ROUTE",
        message: `${gateExcluded.length} employee(s) in the run's scope are paid outside the salary payroll (payment route / not eligible for payroll) and are not in this run`,
        count: gateExcluded.length, employees: gateExcluded.slice(0, 200),
      });
    }
    if (groupMembers) {
      const fed = new Set(input.employees.map((e) => e.id));
      const missing = [...groupMembers].filter((id) => !fed.has(id));
      if (missing.length > 0) {
        await audit(tx, msg, "warning", "payroll_run", p.id, {
          code: "GROUP_MEMBERS_MISSING_FROM_HRMS_FEED",
          message: `${missing.length} pay-group member(s) were not returned by HRMS for this run (inactive, or filtered out there) and are not in this run`,
          count: missing.length, employeeIds: missing.slice(0, 200),
        });
      }
    }
    if (notInService.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "EMPLOYEES_NOT_IN_SERVICE",
        message: `${notInService.length} employee(s) in the HRMS feed are not in service on any day of ${p.month} (joined after it or left before it) and are not in this run`,
        count: notInService.length,
        employees: notInService.slice(0, 200),
      });
    }

    // GAP-PAYROLL-PAY-GROUPS-03 hard invariant: an employee is never in two
    // non-cancelled REGULAR runs for one period. Claim every employee this run
    // pays (race-safe: the claims table's PRIMARY KEY) and refuse the run if
    // any of them is already in another one (a claim, or a slip of a run
    // that pre-dates the claims table). Throwing rolls this whole transaction
    // back, and the caller marks the run failed with this reason.
    if ((p.runType ?? "regular") === "regular" && runEmployeeIds.length > 0) {
      await claimRunEmployees(tx, { tenantId: p.tenantId, runId: p.id, month: p.month, employeeIds: runEmployeeIds });
      const doubled = await findDoubleRunEmployees(tx, p.tenantId, p.month, runEmployeeIds, p.id);
      if (doubled.length > 0) {
        throw new NonRetryableError(`EMPLOYEE_ALREADY_IN_RUN: ${doubled.length} employee(s) are already in another non-cancelled regular payroll run for ${p.month}`);
      }
    }

    // FY/month-index derived from p.month only -- constant for the whole
    // run. Was recomputed identically once per employee inside the loop;
    // hoisted here both as a minor cleanup and because the batched
    // declaration/TDS-YTD pre-fetches below need fyStr/fyStart up front.
    const fyStart = Number(p.month.slice(5, 7)) >= 4 ? Number(p.month.slice(0, 4)) : Number(p.month.slice(0, 4)) - 1;
    const fyStr = `${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")}`;
    const monthIdxInFy = (Number(p.month.slice(5, 7)) - 4 + 12) % 12; // Apr=0..Mar=11

    // PERF-021 (Site A): batch-fetch, once for the whole run instead of once
    // per employee, 6 of the ~9-12 per-employee round trips processPayrollRun
    // previously issued: latest salary revision, LOP ledger, active loans,
    // tax declaration, TDS-YTD, and per-state PT slabs. Each is pure
    // reference/historical data that nothing in this transaction writes, and
    // none has an ordering dependency on any other per-employee step (full
    // per-site analysis in the PR description). Deliberately NOT batched
    // here, for documented correctness reasons: generateRetroArrears's own
    // revision read (stays with its write, per-employee, in-loop, entirely
    // unchanged) and collectAdHocEarnings's 3 FOR UPDATE reads (their lock
    // timing, and the this-run-generated-arrears-must-be-collectible-this
    // -run ordering against generateRetroArrears, are load-bearing).
    const latestRevisionByEmployee = await resolveLatestRevisionsTx(tx as unknown as typeof db, p.tenantId, runEmployeeIds, p.month);
    const lopByEmployee = await lopRepo.getLopForMonthsTx(tx, p.tenantId, runEmployeeIds, p.month);
    const loansByEmployee = await loansRepo.findLoansByEmployeesTx(tx, p.tenantId, runEmployeeIds);
    const declarationByEmployee = await resolveDeclarationsTx(tx as unknown as typeof db, p.tenantId, runEmployeeIds, fyStr, `${p.month}-01`);
    const tdsYtdByEmployee = await resolveTdsYtdMinorsTx(tx as unknown as typeof db, p.tenantId, runEmployeeIds, fyStart, p.month);
    // T-STAT F02: salary actually paid earlier in the FY (s.192 annual estimate).
    const fyPaidByEmployee = await resolveFyPaidToDateTx(tx as unknown as typeof db, p.tenantId, runEmployeeIds, fyStart, p.month);
    // Review SF1: LOP recorded for months with no slip (kept out of the estimate).
    const unrecordedLopByEmployee = await resolveUnrecordedLopDaysTx(tx as unknown as typeof db, p.tenantId, runEmployeeIds, fyStart, p.month);
    const unrecordedEstimated: Array<{ employee: string; months: string[] }> = [];
    // PR #2459 review B1: the first slip of each employee here, and the approved opening YTD.
    const firstSlipMonthByEmployee = await resolveFirstSlipMonthsTx(tx as unknown as typeof db, p.tenantId, runEmployeeIds);
    const openingYtdByEmployee = await resolveOpeningYtdTx(tx as unknown as typeof db, p.tenantId, runEmployeeIds, fyStr);
    const fyGaps: Array<{ employee: string; months: string[] }> = [];
    const openingMismatch: Array<{ employee: string; openingMonths: number; preGoLiveMonths: number }> = [];
    const arrearRecoveryCarried: Array<{ employee: string; employeeId: string; requestedMinor: string; recoveredMinor: string; carriedMinor: string; toPeriod: string }> = [];
    const recoveryDeferred: Array<{ employee: string; employeeId: string; deferredMinor: string }> = [];
    // UAT T-PERIOD D-02b: TDS deducted above the FY liability / TDS held back by the net-pay cap.
    const tdsExcess: Array<{ employee: string; employeeId: string; liabilityMinor: string; deductedMinor: string; excessMinor: string }> = [];
    const tdsCapped: Array<{ employee: string; employeeId: string; dueMinor: string; deductedMinor: string; shortfallMinor: string; finalMonth: boolean }> = [];
    const npsBaseDaMissing: Array<{ employee: string; periods: string[] }> = [];
    // T-STAT F03 / review SF3: every arrears input read once for the whole run.
    const retroContext: RetroArrearsRunContext = (p.runType ?? "regular") === "regular"
      ? { prefetch: await prefetchRetroArrearsTx(tx as unknown as typeof db, p.tenantId, runEmployeeIds, p.month) }
      : {};
    const retroNotDrawn: Array<{ employee: string; periods: string[] }> = [];
    const retroOverdrawn: Array<{ employee: string; period: string; amountMinor: string }> = [];
    const retroSkipped: Array<{ employee: string; periods: string[] }> = [];
    // T-STAT M-ZERO: employees whose slip has no basic pay (HRMS basic missing).
    const zeroBasicEmployees: string[] = [];
    const distinctStateCodes = [...new Set(
      runEmployees
        .map((emp) => (emp as { stateCode?: string | null }).stateCode?.trim().toUpperCase())
        .filter((s): s is string => !!s),
    )];
    const ptSlabsByState = await resolvePtSlabsByStatesTx(tx as unknown as typeof db, p.tenantId, distinctStateCodes, ptAsOf);
    // Article 276(2): PT already deducted this FY, per employee, for the annual cap.
    const ptYtdByEmployee = await ptYtdMinors(tx as unknown as typeof db, p.tenantId, runEmployeeIds, fyStart, p.month);
    // S8 statutory seams (opt-in, statutory-seams.ts). Flags default OFF and the PF-basis table is empty
    // unless an administrator sets a per-employee option, so a tenant that uses none of it computes as before.
    const s8Flags = await resolveSeamFlags(tx as unknown as typeof db, p.tenantId);
    const s8PfBasisRows = await pfWageBasisRowsByEmployee(tx as unknown as typeof db, p.tenantId, runEmployeeIds);
    const s8LwfRules = s8Flags.lwfDeductionEnabled && (p.runType ?? "regular") === "regular"
      ? await lwfRulesByState(tx as unknown as typeof db, p.tenantId, distinctStateCodes, p.month) : null;
    // LWF is a regular-run deduction, once per employee per period: other run types and employees with a live
    // ledger row for the month from another run get none. Employees it could not be applied to are warned about.
    const s8LwfOn = s8Flags.lwfDeductionEnabled && (p.runType ?? "regular") === "regular";
    const s8LwfApplied = s8LwfOn
      ? await lwfAlreadyAppliedEmployees(tx as unknown as typeof db, p.tenantId, p.month, runEmployeeIds, p.id) : new Set<string>();
    const s8LwfUnknown: string[] = [];
    // S8 G1: the locked CTC template versions in force for the month, resolved once per lineage. Flag off (default) => undefined.
    const s8CtcContext = ctcProfileEnabled()
      ? await buildCtcPlanContext(tx as unknown as Parameters<typeof buildCtcPlanContext>[0], p.tenantId, runEmployees, p.month, statutoryConfig)
      : undefined;
    const s8EsiCovered = s8Flags.esiContributionPeriodEnabled
      ? await esiCoveredMonthsByEmployee(tx as unknown as typeof db, p.tenantId, runEmployeeIds, esiContributionPeriodStart(p.month), p.month) : null;

    // Gender-specific PT: employees whose gender HRMS does not hold (or holds as a value no slab
    // targets) while the slabs in force ARE gender-specific are paid on the 'all' slabs only; they
    // are listed in one run-level warning below so payroll can fix the record and re-run.
    const ptGenderUnknownEmployees: string[] = [];
    // PT is per state: with PT versions for more than one state, an employee whose state HRMS does not hold
    // is charged on the tenant-wide fallback slabs, which is a guess; one run-level warning lists them.
    const ptStateUnknownEmployees: string[] = [];

    for (const emp of runEmployees) {
      const cityClass = emp.cityClass ?? "X";
      {
        const empState = (emp as { stateCode?: string | null }).stateCode?.trim().toUpperCase() || undefined;
        if (!empState && ptMultiState) ptStateUnknownEmployees.push(emp.employeeNo ?? emp.id);
        const empPtSlabs = empState ? (ptSlabsByState.get(empState) ?? []) : ptSlabsFallback;
        if (ptGenderUnresolved(empPtSlabs, (emp as { gender?: string | null }).gender)) ptGenderUnknownEmployees.push(emp.employeeNo ?? emp.id);
      }
      // PAY-PROFILES: which computation applies to this employee (govt_scale
      // when HRMS reports no approved profile -- exactly the pre-PAY-PROFILES
      // inputs). Fails the run closed, naming the employee, when a profile's
      // inputs are missing or not yet supported (ctc_contract until PR3).
      // FR 53 x PAY-PROFILES: decide suspension FIRST, keyed on the pay
      // profile (an assigned profile wins over the engagement-type rule), so
      // a suspended consolidated / ctc employee is withheld and flagged
      // rather than failing the run on an unsupported plan.
      const suspension = resolveProfiledSuspension(emp, p.month, subsistenceConfig);
      if (suspension.kind === "withhold") {
        const recorded = await recordRunSuspension(tx as unknown as typeof db, {
          tenantId: p.tenantId, runId: p.id, employeeId: emp.id, employeeNo: emp.employeeNo,
          suspensionId: emp.suspension?.suspensionId ?? null, treatment: "withheld",
          suspensionFrom: emp.suspension?.fromDate ?? null, suspensionTo: emp.suspension?.toDate ?? null,
          daysInMonth: Number(daysInMonth), regularDays: 0, subsistenceDays: 0,
          initialPctBps: null, revisedPctBps: null, subsistenceMinor: 0n, subsistenceDaMinor: 0n,
          flags: [...new Set([...(suspension.plan?.flags ?? []), ...suspension.flags])],
          createdBy: msg.actorId,
        });
        if (recorded) {
          await audit(tx, msg, "pay_withheld", "payroll_run_suspension", p.id, {
            employeeId: emp.id, reason: suspension.flags.join(","),
          });
        }
        continue;
      }
      const planned = planEmployeePay(emp, p.month, daRateBps, allowanceRules, s8CtcContext, defaultPension);
      if (!planned.ok) throw new DomainError(planned.code, planned.message);
      const plan = planned.plan;
      const empDaRateBps = plan.daRateBps;

      // P2: generate retro-arrears for any back-dated salary revision BEFORE
      // collecting earnings, so this run pays them. Only the regular run
      // generates them (idempotent index makes re-runs a no-op anyway).
      // PAY-PROFILES: not for consolidated pay (no revision-driven basic);
      // HRA deltas honour the floor in force for each historical period.
      if ((p.runType ?? "regular") === "regular" && plan.applyRevisions) {
        const slipProfile = plan.slipProfile;
        const retro = await generateRetroArrears(
          tx as unknown as typeof db, p.tenantId, emp.id, p.month, cityClass, msg.actorId,
          {
            hraFloorForPeriod: (period) => resolveAllowanceRules(allowanceRuleRows, p.tenantId, period).hraFloorMinor[cityClass],
            ...(plan.arrearDaBasis === "plan_rate" ? { daRateBpsOverride: plan.daRateBps } : {}),
            ...(slipProfile.kind === "deputation_parent_scale" ? {
              deputationAllowanceForPeriod: (period: string, basic: bigint) => {
                const station = slipProfile.allowance.stationType;
                const rule = station ? resolveAllowanceRules(allowanceRuleRows, p.tenantId, period).deputation[station] : null;
                return deputationAllowanceMinor(basic, { ...slipProfile.allowance, rule }).amountMinor;
              },
            } : {}),
          },
          retroContext,
        );
        const who = emp.employeeNo ?? emp.id;
        if (retro.notDrawnPeriods.length > 0) retroNotDrawn.push({ employee: who, periods: retro.notDrawnPeriods });
        if (retro.skippedPeriods.length > 0) retroSkipped.push({ employee: who, periods: retro.skippedPeriods });
        for (const o of retro.overdrawn) retroOverdrawn.push({ employee: who, period: o.period, amountMinor: o.amountMinor.toString() });
      }

      // P2: source current Basic from the latest revision effective on/before the
      // run month; fall back to the HRMS-provided basic when no revision exists.
      // PERF-021 (Site A): batched pre-fetch (latestRevisionByEmployee)
      // replaces the per-employee resolveLatestRevision query; a miss means
      // no qualifying revision, matching resolveLatestRevision's own null.
      // PAY-PROFILES: the fallback is the PROFILE's basic (parent / post basic
      // for deputation, the consolidated amount -- never revision-driven).
      const revision = plan.applyRevisions ? latestRevisionByEmployee.get(emp.id) ?? null : null;
      const scaleBasicMinor = revision ? revision.newBasicMinor : plan.profileBasicMinor;
      // T-STAT M-ZERO: no basic pay at all (not a suspension) -- flagged on the run, blocks approval.
      if (scaleBasicMinor === 0n && suspension.kind !== "subsistence") zeroBasicEmployees.push(emp.employeeNo ?? emp.id);
      const daMinor = (scaleBasicMinor * empDaRateBps) / 10000n;
      const subsistence: SubsistenceEarnings | null = suspension.kind === "subsistence"
        ? computeSubsistenceEarnings({
          // PAY-PROFILES x FR 53: the PROFILE's basic and DA (parent/post basic
          // and, for a parent-State-DA deputationist, the parent rate), the HRA
          // floor, and an Option A deputation allowance pro-rated to the
          // regular days (it stops for suspended days -- VERIFY against FR 53).
          basicMinor: scaleBasicMinor,
          daRateBps: empDaRateBps,
          cityClass,
          rawComponents: plan.applyRunStructure ? rawComponents : [],
          plan: suspension.plan,
          hraFloorMinor: plan.hraFloorMinor,
          deputationAllowanceMinor: plan.slipProfile.kind === "deputation_parent_scale"
            ? deputationAllowanceMinor(scaleBasicMinor, plan.slipProfile.allowance).amountMinor
            : 0n,
        })
        : null;
      // M2 (LOP double-count): one authoritative source per (employee, month).
      // The local LOP ledger (fed by leave/attendance events) takes precedence
      // when any ledger row exists for the month; otherwise we fall back to the
      // HRMS payroll-input feed. We never add the two together — that deducted
      // the same LOP twice.
      // PERF-021 (Site A): batched pre-fetch (lopByEmployee) replaces the
      // per-employee getLopForMonthTx query; a miss means no ledger rows for
      // the month, matching getLopForMonthTx's own { hasLedger:false, days:0 }.
      const ledgerLop = lopByEmployee.get(emp.id) ?? { hasLedger: false, days: 0 };
      const attendanceLopDays = ledgerLop.hasLedger ? ledgerLop.days : (input.lopDays[emp.id] ?? 0);
      // BUG-1 fix + UAT L2-N5: days of the run month the employee is NOT in
      // service -- before dateOfJoining, after dateOfLeaving (the last day in
      // service) -- are unpaid, on top of (added to, not instead of) the
      // leave/attendance LOP above. The two sources cannot legitimately overlap
      // -- no attendance/leave row can exist for a day out of service -- but
      // Math.min(daysInMonth, ...) below is a belt-and-suspenders cap so we
      // never withhold pay for more days than the month actually has.
      // Employees in service on NO day of the month never reach this loop
      // (runEmployees above). HRMS drops a separated employee from the feed
      // altogether (their last month is the Full & Final Settlement flow's job);
      // dateOfLeaving is honoured when the feed carries it.
      const service = servicePeriodInMonth(p.month, emp.dateOfJoining, emp.dateOfLeaving);
      const joiningUnpaidDays = service.daysNotInService;
      // FR 53: LOP can only fall on days the employee was otherwise paid as
      // normal; the suspended days already earn only the subsistence allowance.
      const lopDays = Math.min(
        suspension.kind === "subsistence" ? suspension.plan.regularDays : Number(daysInMonth),
        attendanceLopDays + joiningUnpaidDays,
      );
      const notInServiceLopDays = Math.min(lopDays, joiningUnpaidDays);
      // GAP-HR-LEAVE-APPLY-05: lopDays may now carry a half-day fraction, so the
      // bigint maths runs in hundredths of a day. For a whole-day count this is
      // algebraically identical to the old BigInt(lopDays) formula (the factor
      // 100 cancels before the single integer division).
      // LOP daily rate on (Basic + DA) over actual days in month. Multiply
      // before dividing (LOW, payroll-calc audit): dividing first truncated
      // the per-day rate before scaling by lopDays, under-withholding LOP by
      // up to a few sub-rupee paise per employee per run.
      // PAY-PROFILES: consolidated pay is instead PRO-RATED for paid days (no
      // LOP line), so PF/ESI fall on the wages actually earned.
      const prorate = plan.lopMode === "prorate";
      // S8 G1: a CTC employee is paid line by line, prorated by calendar days (modules/ctc); undefined for everyone else.
      const ctcPaid = plan.ctc
        ? prorateExpansion(plan.ctc.expansion, { lopDays, notInServiceDays: notInServiceLopDays, daysInMonth }, statutoryConfig, { pfApplicable: plan.ctc.pfApplicable, esiEligible: plan.ctc.esiEligible })
        : null;
      // S8 G1: the CTC terms' EPF wage policy is authoritative for a CTC employee. A #2487 per-employee seam row that says
      // otherwise would book a PF the solver did not carve out of CTC, so the employee is refused by name instead.
      if (plan.ctc && (s8PfBasisRows.get(emp.id)?.length ?? 0) > 0 && pfWageBasisFor(s8PfBasisRows.get(emp.id), p.month) !== plan.ctc.expansion.epfWagePolicy) {
        throw new DomainError("CTC_PF_POLICY_MISMATCH", `employee ${emp.employeeNo}: the CTC terms say EPF on '${plan.ctc.expansion.epfWagePolicy}' wages but the per-employee PF wage basis for ${p.month} says '${pfWageBasisFor(s8PfBasisRows.get(emp.id), p.month)}'; align them (the CTC terms are authoritative) before running payroll`);
      }
      const basicMinor = ctcPaid
        ? ctcPaid.basicMinor
        : prorate
        ? roundRupee(proratedPayMinor(scaleBasicMinor, lopDays, daysInMonth))
        : scaleBasicMinor;
      // PAY-PROFILES (Option A): LOP also reduces the deputation allowance
      // pro rata (it is paid for days on duty), alongside Basic + DA.
      const depAllowForLop = plan.slipProfile.kind === "deputation_parent_scale"
        ? deputationAllowanceMinor(basicMinor, plan.slipProfile.allowance).amountMinor
        : 0n;
      // UAT L2-N5: HRA accrues by the day exactly like Basic + DA, so LOP falls on
      // it too (it used to be paid in full for LOP days, and for a whole month
      // before joining). The same HRA computeSlip pays: none on consolidated pay;
      // FR 53 subsistence prices its own HRA. Structure earnings (e.g.
      // transport) carry no LOP-applicable flag, so leave LOP does not reach
      // them, but they do not accrue before joining / after leaving either.
      const lopExcluded = prorate || suspension.kind === "subsistence";
      const hraForLop = lopExcluded || plan.slipProfile.kind === "consolidated_contract"
        ? 0n
        : govtHraMinor(basicMinor, cityClass, empDaRateBps, plan.hraFloorMinor);
      const structureForLop = lopExcluded || !plan.applyRunStructure ? 0n : structureEarningsMinor(basicMinor, rawComponents);
      const lopDeduction = prorate
        ? 0n
        : lopDeductionMinor(basicMinor + daMinor + depAllowForLop + hraForLop, lopDays, daysInMonth)
          + lopDeductionMinor(structureForLop, notInServiceLopDays, daysInMonth);

      // Iter2: real loan recovery — split interest/principal, cap at outstanding.
      // P3: the actual EMI withheld may be capped by the protected-net floor, so
      // we only COMPUTE candidate installments here and defer the ledger writes
      // until AFTER computeSlip tells us how much recovery was actually applied.
      // The carried-forward (unrecovered) portion must NOT reduce the loan
      // outstanding — it is recovered in a future run.
      // PERF-021 (Site A): batched pre-fetch (loansByEmployee) replaces the
      // per-employee findLoansByEmployeeTx query; a miss means no loans.
      const loans = loansByEmployee.get(emp.id) ?? [];
      const loanPlans: Array<{ loanId: string; principal: bigint; interest: bigint; outstanding: bigint }> = [];
      let emiTotal = 0n;
      for (const l of loans) {
        if (l.status !== "disbursed" || l.outstandingMinor <= 0n) continue;
        const monthlyRateBps = BigInt(Math.round(Number(l.interestRatePct ?? 0) * 100)); // pct -> bps
        const interest = (l.outstandingMinor * monthlyRateBps) / 120000n; // /100/12 in bps
        let principal = l.emiMinor - interest;
        if (principal < 0n) principal = 0n;
        if (principal > l.outstandingMinor) principal = l.outstandingMinor;
        const deduction = principal + interest;
        if (deduction <= 0n) continue;
        emiTotal += deduction;
        loanPlans.push({ loanId: l.id, principal, interest, outstanding: l.outstandingMinor });
      }

      const adHoc: Array<{ code: string; name: string; type: "earning" | "deduction"; amountMinor: bigint; lopDays?: number; daysInMonth?: number; notInServiceDays?: number }> = [];
      // UAT L2-N5: the LOP line records its days, so the arrears payable share
      // of the month (payableShare) no longer has to infer them from amounts.
      // Review SF2: the out-of-service days ride on the LOP line separately, so
      // the ECR reports NCP days = attendance / leave LOP only.
      if (lopDeduction > 0n) adHoc.push({ code: "LOP", name: "Loss of Pay", type: "deduction" as const, amountMinor: lopDeduction, lopDays, daysInMonth: Number(daysInMonth), notInServiceDays: notInServiceLopDays });
      if (emiTotal > 0n) adHoc.push({ code: "LOAN_EMI", name: "Loan EMI", type: "deduction" as const, amountMinor: emiTotal });

      // Government advances (advances module): the schedule rows due in/before this period become ONE
      // ADVANCE_RECOVERY deduction, subject to the same statutory / protected-net cap as LOAN_EMI. The rows
      // are locked here and posted below for the amount the slip actually withheld.
      const advanceDue = await collectDueRecoveries(tx as unknown as AdvanceEx, p.tenantId, emp.id, p.month);
      const advanceDueTotal = advanceDue.reduce((sum, d) => sum + d.remainingMinor, 0n);
      if (advanceDueTotal > 0n) adHoc.push({ code: "ADVANCE_RECOVERY", name: "Advance Recovery", type: "deduction" as const, amountMinor: advanceDueTotal });

      // P1: disburse recorded-but-dead earnings — pending/approved arrears,
      // approved bonus, approved reimbursements due by this month — as ad-hoc
      // EARNING components. Source rows are marked consumed after the slip is
      // persisted so they pay exactly once.
      const earned = await collectAdHocEarnings(tx as unknown as typeof db, p.tenantId, emp.id, p.month);
      if (earned.pensionBaseDaMissingPeriods.length > 0) npsBaseDaMissing.push({ employee: emp.employeeNo ?? emp.id, periods: earned.pensionBaseDaMissingPeriods });
      for (const c of earned.components) adHoc.push(c);

      // PERF-021 (Site A): fyStart/fyStr/monthIdxInFy now hoisted above the
      // loop (p.month-only, constant for the run); decl/tdsYtdMinor now come
      // from the batched pre-fetches (declarationByEmployee/tdsYtdByEmployee)
      // instead of a per-employee resolveDeclaration/resolveTdsYtdMinor
      // query. A miss on either matches that function's own "no rows" value
      // (null for declaration, 0n for TDS-YTD).
      const decl = declarationByEmployee.get(emp.id) ?? null;
      // PR #2459 review B1: an approved opening YTD is authoritative -- the
      // previous-employer figures (Form 12B) replace the declaration, and the
      // salary / TDS paid here before go-live are actuals, not estimates.
      const opening = openingYtdByEmployee.get(emp.id);
      const preGoLive = opening?.preGoLive;
      const priorEmployer = opening?.priorEmployer;
      const prevSalaryMinor = priorEmployer ? priorEmployer.salaryMinor : (decl?.prevEmployerSalaryMinor ?? 0n);
      // Sec 192 true-up: prev-employer TDS counts toward tax already deducted this FY.
      const tdsYtdMinor = (tdsYtdByEmployee.get(emp.id) ?? 0n)
        + (priorEmployer ? priorEmployer.tdsMinor : (decl?.prevEmployerTdsMinor ?? 0n))
        + (preGoLive?.tdsMinor ?? 0n);
      // F02 + review SF1 + PR #2459 review B1: in-service months with no regular
      // slip. Only those BEFORE the later of go-live and the first slip here,
      // with no opening YTD, are estimated (TDS presumed; acknowledgement
      // required). A gap after that boundary is neither estimated nor presumed.
      const paid = fyPaidByEmployee.get(emp.id) ?? { grossMinor: 0n, months: 0, recordedMonths: [] };
      const unrecordedAll = unrecordedFyMonthList(fyStart, p.month, emp.dateOfJoining, paid.recordedMonths);
      const boundary = presumptionBoundaryMonth(tdsSettings.goLiveDate, firstSlipMonthByEmployee.get(emp.id) ?? null, p.month);
      // Delta review SF1: a pre-go-live opening YTD covers only the months it
      // states (the earliest pre-boundary months); the rest are still presumed
      // (acknowledged). A previous-employer opening alone never disables the
      // presumption for this employer months. The legacy tax-declaration
      // previous salary (T-STAT SF1) keeps replacing the estimate.
      const legacyDeclaredPrev = !priorEmployer && (decl?.prevEmployerSalaryMinor ?? 0n) > 0n;
      const rawSplit = splitUnrecordedMonths(unrecordedAll, boundary, legacyDeclaredPrev);
      const covered = preGoLive ? Math.min(preGoLive.months, rawSplit.presumed.length) : 0;
      const split = { presumed: rawSplit.presumed.slice(covered), gaps: rawSplit.gaps };
      if (preGoLive && preGoLive.months !== rawSplit.presumed.length) {
        openingMismatch.push({ employee: emp.employeeNo ?? emp.id, openingMonths: preGoLive.months, preGoLiveMonths: rawSplit.presumed.length });
      }
      let unrecordedLopMinor = 0n;
      {
        const ledger = unrecordedLopByEmployee.get(emp.id);
        for (const m of split.presumed) {
          const days = ledger?.get(m) ?? 0;
          if (days > 0) {
            const dim = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
            // UAT L2-N5: LOP falls on HRA as on Basic + DA (consolidated pay: no HRA).
            const hraM = plan.slipProfile.kind === "consolidated_contract" ? 0n : govtHraMinor(scaleBasicMinor, cityClass, empDaRateBps, plan.hraFloorMinor);
            unrecordedLopMinor += lopDeductionMinor(plan.ctc ? plan.ctc.expansion.grossMinor : scaleBasicMinor + daMinor + hraM, Math.min(days, dim), BigInt(dim));
          }
        }
      }
      if (split.presumed.length > 0) unrecordedEstimated.push({ employee: emp.employeeNo ?? emp.id, months: split.presumed });
      if (split.gaps.length > 0 && !legacyDeclaredPrev) fyGaps.push({ employee: emp.employeeNo ?? emp.id, months: split.gaps });
      const fyPaidForTds = {
        grossMinor: paid.grossMinor + (preGoLive?.salaryMinor ?? 0n), months: paid.months + (preGoLive?.months ?? 0),
        unrecordedMonths: split.presumed.length, unrecordedLopMinor,
      };
      // The last FY month, or the month of separation: no later true-up exists.
      const separating = !!emp.dateOfLeaving && emp.dateOfLeaving.slice(0, 7) === p.month;
      const finalTdsMonth = 12 - monthIdxInFy === 1 || separating;

      // Engagement statutory gates carried on the run input (default: on).
      const eng = emp as { statutoryPf?: boolean; statutoryEsi?: boolean; statutoryNps?: boolean };
      const result = await computeAndInsertSlip(tx, msg, {
        // Review SF1: EPS eligibility from the HRMS EPF membership facts.
        dateOfJoining: emp.dateOfJoining,
        epfFacts: (emp as { epf?: EpsMembershipFacts }).epf ?? {},
        runId: p.id,
        tenantId: p.tenantId,
        employeeId: emp.id,
        employeeNo: emp.employeeNo,
        // FR 53: the slip's basic is the basic actually paid (regular days).
        basicMinor: subsistence ? subsistence.regularBasicMinor : basicMinor,
        ...(subsistence ? { earningsOverride: subsistence, suspended: true } : {}),
        month: p.month,
        statutoryConfig,
        pensionScheme: plan.pensionScheme,
        ...(eng.statutoryPf != null ? { statutoryPf: eng.statutoryPf } : {}),
        ...(eng.statutoryEsi != null ? { statutoryEsi: eng.statutoryEsi } : {}),
        ...(eng.statutoryNps != null ? { statutoryNps: eng.statutoryNps } : {}),
        daRateBps: empDaRateBps,
        cityClass,
        payProfile: plan.slipProfile,
        hraFloorMinor: plan.hraFloorMinor,
        profileSnapshot: ctcPaid && plan.ctc
          ? { ...plan.snapshot, ...ctcPaidSnapshot(plan.ctc, ctcPaid, { lopDays, notInServiceDays: notInServiceLopDays, daysInMonth: Number(daysInMonth) }) }
          : plan.snapshot,
        ...(ctcPaid && plan.ctc ? {
          earningsOverride: ctcEarningsOverride(ctcPaid),
          ctcSlip: { templateId: plan.ctc.template.structureId, templateVersion: plan.ctc.template.templateVersion, gratuityProvisionMinor: ctcPaid.gratuityMinor },
        } : {}),
        // T-STAT M-PT-BASIS (F08): the slab is looked up on the monthly salary
        // (gross earnings less LOP, computed by computeSlip), not Basic + DA.
        // FR 53: for a suspended employee that is what is actually paid.
        ptForSalaryMinor: (monthlySalaryMinor: bigint) => computePtMonthMinor(
          // Gender-specific slabs: the employee's HRMS gender picks slabs of that gender over 'all'.
          // H14 FIX: use employee's state_code for PT schedule lookup.
          // Falls back to tenant-level slabs when employee has no state.
          // PERF-021 (Site A): batched pre-fetch (ptSlabsByState) replaces
          // the per-employee resolvePtSlabs query; a state with no slab
          // version in force is absent from the Map, matching resolvePtSlabs's
          // own "no rows for this state" `[]` (never the tenant-wide fallback).
          (emp as { stateCode?: string | null }).stateCode?.trim()
            ? (ptSlabsByState.get((emp as { stateCode?: string }).stateCode!.trim().toUpperCase()) ?? [])
            : ptSlabsFallback,
          monthlySalaryMinor,
          p.month,
          ptYtdByEmployee.get(emp.id) ?? 0n,
          (emp as { gender?: string | null }).gender,
        ),
        taxRegime: decl?.regime ?? emp.taxRegime ?? "new",
        fyStartYear: fyStart,
        tdsYtdMinor,
        monthsRemaining: 12 - monthIdxInFy,
        fyPaidToDate: fyPaidForTds,
        presumedMonthsAuthoritative: true,
        tdsFlags: { presumedMonths: split.presumed.length, finalMonth: finalTdsMonth },
        arrearPensionBaseMinor: earned.arrearPensionBaseMinor,
        protectedNetFloorMinor,
        maxDeductionShareBps,
        ...(decl
          ? { declaration: { rentPaidAnnualMinor: decl.rentPaidAnnualMinor, ded80cMinor: decl.ded80cMinor, ded80dMinor: decl.ded80dMinor, otherDedMinor: decl.otherDedMinor, prevEmployerSalaryMinor: prevSalaryMinor, otherSourcesIncomeMinor: decl.otherSourcesIncomeMinor, perquisitesMinor: decl.perquisitesMinor } }
          : prevSalaryMinor > 0n ? { declaration: { prevEmployerSalaryMinor: prevSalaryMinor } } : {}),
        rawComponents: plan.applyRunStructure ? rawComponents : [],
        components: adHoc,
        ...s8SeamParams(emp, p.month, s8PfBasisRows, s8LwfRules, s8EsiCovered, s8LwfApplied, s8LwfUnknown),
        // S8 G1: "PF on actual basic" chosen on the CTC terms (owner decision 2) overrides the seam default.
        ...(plan.ctc?.expansion.epfWagePolicy === "actual" ? { pfWageBasis: "actual" as const } : {}),
      });

      // P3: record loan repayments for the EMI that was ACTUALLY withheld after
      // the protected-net floor (computeSlip may have trimmed/dropped the EMI
      // line). The unrecovered remainder stays on the loan outstanding and is
      // carried forward to a future run.
      if (result.tdsExcessMinor > 0n) {
        tdsExcess.push({ employee: emp.employeeNo ?? emp.id, employeeId: emp.id, liabilityMinor: result.tdsLiabilityMinor.toString(), deductedMinor: tdsYtdMinor.toString(), excessMinor: result.tdsExcessMinor.toString() });
      }
      if (result.tdsShortfallMinor > 0n) {
        tdsCapped.push({ employee: emp.employeeNo ?? emp.id, employeeId: emp.id, dueMinor: (result.tdsMinor + result.tdsShortfallMinor).toString(), deductedMinor: result.tdsMinor.toString(), shortfallMinor: result.tdsShortfallMinor.toString(), finalMonth: finalTdsMonth });
      }
      if (result.recoveryCarryForwardMinor > 0n) {
        recoveryDeferred.push({ employee: emp.employeeNo ?? emp.id, employeeId: emp.id, deferredMinor: result.recoveryCarryForwardMinor.toString() });
      }
      // Delta review B3: an arrear (overpayment) recovery trimmed by the deduction
      // limit / protected net pay is NOT lost: the part not deducted is re-raised
      // as an approved ARREAR_RECOVERY row for the next month (source
      // carry_forward, linked to this run), collected there under the same rules
      // (statutory first, then recoveries, within the cap). The collected source
      // rows are closed by this run; together they recover exactly the total.
      {
        const requested = adHoc.filter((c) => c.code === "ARREAR_RECOVERY").reduce((s, c) => s + c.amountMinor, 0n);
        const recovered = result.deductions.filter((d) => d.code === "ARREAR_RECOVERY").reduce((s, d) => s + d.amountMinor, 0n);
        const carried = requested - recovered;
        if (carried > 0n) {
          const toPeriod = nextMonthOf(p.month);
          await tx.execute(sql`
            INSERT INTO payroll.payroll_arrears (tenant_id, employee_id, component_code, from_period, to_period, old_amount_minor, new_amount_minor, difference_minor, reason, status, source, carried_from_run_id, created_by)
            VALUES (${p.tenantId}::uuid, ${emp.id}::uuid, ${"ARREAR_RECOVERY"}, ${toPeriod}, ${toPeriod}, 0, 0, ${carried},
              ${`Recovery deferred by the deduction limit in ${p.month} (run ${p.id.slice(0, 8)}); Rs ${(recovered / 100n).toString()} of Rs ${(requested / 100n).toString()} recovered`},
              ${"approved"}, ${"carry_forward"}, ${p.id}::uuid, ${msg.actorId}::uuid)
          `);
          arrearRecoveryCarried.push({ employee: emp.employeeNo ?? emp.id, employeeId: emp.id, requestedMinor: requested.toString(), recoveredMinor: recovered.toString(), carriedMinor: carried.toString(), toPeriod });
        }
      }
      const appliedEmi = result.deductions.find((d) => d.code === "LOAN_EMI")?.amountMinor ?? 0n;
      let emiToAllocate = appliedEmi;
      for (const plan of loanPlans) {
        if (emiToAllocate <= 0n) break;
        const planTotal = plan.principal + plan.interest;
        const take = planTotal <= emiToAllocate ? planTotal : emiToAllocate;
        emiToAllocate -= take;
        // Interest is recovered first within an installment; the rest is principal.
        const interestPaid  = take <= plan.interest ? take : plan.interest;
        const principalPaid = take - interestPaid;
        if (take <= 0n) continue;
        const newOutstanding = plan.outstanding - principalPaid;
        const installmentNo = (await loansRepo.countRepayments(tx, plan.loanId)) + 1;
        await loansRepo.insertRepayment(tx, {
          id: randomUUID(), tenantId: p.tenantId, loanId: plan.loanId, runId: p.id,
          installmentNo, principalMinor: principalPaid, interestMinor: interestPaid, totalMinor: take,
          // F126: "deducted" (withheld from this run's salary) -- the CHECK
          // constraint (migration 0027) has no "paid"; writing it failed the run.
          currency: "INR", status: "deducted", paidAt: new Date(),
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        await loansRepo.updateLoan(tx, plan.loanId, {
          outstandingMinor: newOutstanding,
          status: newOutstanding <= 0n ? "closed" : "disbursed",
          updatedBy: msg.actorId,
        });
      }

      // Government advances: post what the slip ACTUALLY withheld (it may be trimmed by the protected-net
      // floor); the unrecovered remainder stays pending and is collected by a later run.
      if (advanceDue.length > 0) {
        const appliedAdvance = result.deductions.find((d) => d.code === "ADVANCE_RECOVERY")?.amountMinor ?? 0n;
        const applied = await applyRecoveries(tx as unknown as AdvanceEx, {
          tenantId: p.tenantId, runId: p.id, actorId: msg.actorId, period: p.month, due: advanceDue, appliedMinor: appliedAdvance,
        });
        for (const a of applied) {
          await enqueue(tx, {
            topic: EVENTS.advanceRecovered, eventType: EVENTS.advanceRecovered,
            tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: { advanceId: a.advanceId, employeeId: emp.id, runId: p.id, period: p.month, principalMinor: a.principalMinor.toString(), interestMinor: a.interestMinor.toString(), closed: a.closed },
          });
        }
      }

      // C2: mark the consumed source rows so a concurrent/second run does NOT pay
      // them again. Every UPDATE is conditional on the marker still being NULL and
      // scoped to the tenant, and we VERIFY the affected rowcount equals the number
      // of rows we collected. If a row was already consumed by a concurrent run
      // (rowcount short), we abort the whole transaction so this run pays nothing
      // it could not exclusively claim — the bonus/arrear/reimb is paid in exactly
      // one slip. (The FOR UPDATE lock in collectAdHocEarnings normally serialises
      // the runs; this rowcount check is the belt-and-suspenders guarantee.)
      if (earned.arrearIds.length > 0) {
        const updated = (await tx.execute(sql`
          UPDATE payroll.payroll_arrears SET status = 'paid', run_id = ${p.id}::uuid
          WHERE id = ANY(${sql`ARRAY[${sql.join(earned.arrearIds.map((id) => sql`${id}::uuid`), sql`, `)}]`})
            AND run_id IS NULL AND tenant_id = ${p.tenantId}::uuid
          RETURNING id
        `)) as unknown as Array<{ id: string }>;
        if (updated.length !== earned.arrearIds.length) {
          throw new DomainError("ARREAR_ALREADY_CONSUMED", `arrears double-pay race: expected ${earned.arrearIds.length} unconsumed rows, claimed ${updated.length}`);
        }
      }
      if (earned.bonusIds.length > 0) {
        const updated = (await tx.execute(sql`
          UPDATE payroll.payroll_bonus SET status = 'paid', paid_in_run_id = ${p.id}::uuid
          WHERE id = ANY(${sql`ARRAY[${sql.join(earned.bonusIds.map((id) => sql`${id}::uuid`), sql`, `)}]`})
            AND paid_in_run_id IS NULL AND tenant_id = ${p.tenantId}::uuid
          RETURNING id
        `)) as unknown as Array<{ id: string }>;
        if (updated.length !== earned.bonusIds.length) {
          throw new DomainError("BONUS_ALREADY_CONSUMED", `bonus double-pay race: expected ${earned.bonusIds.length} unconsumed rows, claimed ${updated.length}`);
        }
      }
      if (earned.reimbIds.length > 0) {
        const updated = (await tx.execute(sql`
          UPDATE payroll.payroll_reimbursements SET status = 'paid', paid_in_run_id = ${p.id}::uuid
          WHERE id = ANY(${sql`ARRAY[${sql.join(earned.reimbIds.map((id) => sql`${id}::uuid`), sql`, `)}]`})
            AND paid_in_run_id IS NULL AND tenant_id = ${p.tenantId}::uuid
          RETURNING id
        `)) as unknown as Array<{ id: string }>;
        if (updated.length !== earned.reimbIds.length) {
          throw new DomainError("REIMB_ALREADY_CONSUMED", `reimbursement double-pay race: expected ${earned.reimbIds.length} unconsumed rows, claimed ${updated.length}`);
        }
      }

      if (suspension.kind === "subsistence" && subsistence) {
        const recorded = await recordRunSuspension(tx as unknown as typeof db, {
          tenantId: p.tenantId, runId: p.id, employeeId: emp.id, employeeNo: emp.employeeNo,
          suspensionId: emp.suspension?.suspensionId ?? null, treatment: "subsistence",
          suspensionFrom: emp.suspension?.fromDate ?? null, suspensionTo: emp.suspension?.toDate ?? null,
          daysInMonth: suspension.plan.daysInMonth, regularDays: suspension.plan.regularDays,
          subsistenceDays: suspension.plan.subsistenceDays,
          initialPctBps: subsistenceConfig.initialPctBps, revisedPctBps: suspension.plan.revisedPctBps,
          subsistenceMinor: subsistence.subsistenceMinor, subsistenceDaMinor: subsistence.subsistenceDaMinor,
          flags: suspension.plan.flags, createdBy: msg.actorId,
        });
        if (recorded) {
          await audit(tx, msg, "subsistence_applied", "payroll_run_suspension", p.id, {
            employeeId: emp.id,
            subsistenceMinor: subsistence.subsistenceMinor.toString(),
            subsistenceDaMinor: subsistence.subsistenceDaMinor.toString(),
            subsistenceDays: suspension.plan.subsistenceDays,
            flags: suspension.plan.flags,
          });
        }
      }

      // Single source of truth: totals come from the same computed result.
      totalGross += result.grossMinor;
      totalNet += result.netPayMinor;
    }

    // M1: totals must reflect ALL slips of the run (newly computed + any from a
    // prior partial pass), not just this pass's accumulator. Read back the
    // authoritative slip set inside the same transaction.
    void totalGross; void totalNet;
    const allSlips = await repo.listSlipsByRunTx(tx, p.id, p.tenantId);
    const runGross = allSlips.reduce((s, sl) => s + sl.grossMinor, 0n);
    const runNet = allSlips.reduce((s, sl) => s + sl.netPayMinor, 0n);

    await repo.updateRun(tx, p.id, {
      totalGrossMinor: runGross,
      totalNetMinor: runNet,
      // UAT L2-N3: the computation is finished -- the run is now ready for
      // review and approval (it was left at "processing", which made a run
      // being computed indistinguishable from one ready to approve).
      status: "computed",
      updatedBy: msg.actorId,
    });

    // GAP-PAYROLL-REGISTER-WRITER: department-wise register rows, aggregated
    // from the same authoritative slip set as the run totals above and
    // written in the same transaction (rebuilt whole on every pass).
    await rebuildRunRegister(tx as unknown as typeof db, { tenantId: p.tenantId, runId: p.id, period: p.month }, registerDepartments);
    // PAY-PROFILES: the HRA minimum floor is an explicit ops step; record on
    // the run's audit trail when this month was paid without one.
    // T-STAT M-ZERO: slips with no basic pay are listed on the run; approval
    // is refused while any remain without an explicit per-employee exclusion.
    if (zeroBasicEmployees.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "ZERO_BASIC_SLIPS",
        message: `${zeroBasicEmployees.length} employee(s) have no basic pay in HRMS for ${p.month}; their slips are Rs 0. Fix HRMS basic and re-run, or exclude each one explicitly when approving`,
        count: zeroBasicEmployees.length,
        employees: zeroBasicEmployees.slice(0, 200),
      });
    }
    // Review SF4: the arrears this run pays, per employee, before approval.
    const arrearsReview = slipsCarryArrears(allSlips)
      ? arrearsReviewOf(allSlips, await resolveArrearsReviewThresholdBps(tx as unknown as typeof db, p.tenantId))
      : { totalArrearsMinor: 0n, employees: [] };
    if (arrearsReview.employees.length > 0) {
      const needReview = arrearsReview.employees.filter((e) => e.requiresReview);
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "ARREARS_RAISED",
        message: `${arrearsReview.employees.length} employee(s) are paid arrears totalling Rs ${(arrearsReview.totalArrearsMinor / 100n).toString()} in this run; ${needReview.length} above the review threshold need an acknowledgement to approve`,
        count: arrearsReview.employees.length,
        totalMinor: arrearsReview.totalArrearsMinor.toString(),
        requiresReviewCount: needReview.length,
        employees: arrearsReview.employees.slice(0, 200).map((e) => ({ employee: e.employeeNo, arrearsMinor: e.arrearsMinor.toString(), requiresReview: e.requiresReview })),
      });
    }
    // UAT T-PERIOD D-02b: TDS already deducted this FY above the liability --
    // nothing more is deducted (s.192(3) adjusts only within the FY; the
    // employee claims the refund in the return). Reported, never recovered.
    if (tdsExcess.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "TDS_EXCESS_DEDUCTED",
        message: `${tdsExcess.length} employee(s) have had more TDS deducted this FY than their estimated tax liability; no TDS is deducted from them this month. The excess is refundable to the employee through the income-tax return (Form 16 shows it); check the declarations and previous-office salary`,
        count: tdsExcess.length,
        employees: tdsExcess.slice(0, 200),
      });
    }
    if (tdsCapped.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "TDS_CAPPED_BY_NET_PAY",
        message: `${tdsCapped.length} employee(s) owe more TDS this month than the deduction limit allows (${maxDeductionShareBps / 100}% of wages earned${tdsSettings.deductionCapApplies ? ", Code on Wages 2019 s.18(2)" : ", wage-law cap not applied: protected net pay only"}). In the last FY month or the separation month the shortfall cannot be recovered through payroll this FY -- collect separately or adjust before Form 16; in any other month the next s.192 true-up recomputes it within the same limit. Each case is listed in the approval review`,
        count: tdsCapped.length,
        maxDeductionShareBps,
        unrecoverableCount: tdsCapped.filter((e) => e.finalMonth).length,
        employees: tdsCapped.slice(0, 200),
      });
    }
    if (arrearRecoveryCarried.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "ARREAR_RECOVERY_CARRIED_FORWARD",
        message: `${arrearRecoveryCarried.length} employee(s) had part of an overpayment (arrear) recovery deferred by the deduction limit; the balance is raised as an outstanding ARREAR_RECOVERY for the next month (visible in the employee arrears)`,
        count: arrearRecoveryCarried.length,
        employees: arrearRecoveryCarried.slice(0, 200),
      });
    }
    if (openingMismatch.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "OPENING_YTD_MONTHS_MISMATCH",
        message: `${openingMismatch.length} employee(s) have a pre-go-live opening YTD covering a different number of months than they were in service before go-live / their first slip here; months not covered are presumed (acknowledgement required)`,
        count: openingMismatch.length,
        employees: openingMismatch.slice(0, 200),
      });
    }
    if (recoveryDeferred.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "RECOVERY_DEFERRED_BY_DEDUCTION_CAP",
        message: `${recoveryDeferred.length} employee(s) have loan / arrear recovery deferred: statutory deductions come first and the total stays within the deduction limit (Code on Wages 2019 s.18(2)) and the protected net pay. A loan keeps its outstanding balance (its tenure extends); an arrear recovery balance is re-raised for the next month`,
        count: recoveryDeferred.length,
        employees: recoveryDeferred.slice(0, 200),
      });
    }
    if (fyGaps.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "FY_MONTHS_WITHOUT_SLIP",
        message: `${fyGaps.length} employee(s) have FY months after their first slip here with no slip (e.g. a skipped month). No salary is estimated and no TDS presumed for them; arrears paid later are taxed when paid`,
        count: fyGaps.length,
        employees: fyGaps.slice(0, 50),
      });
    }
    // Review SF1: months estimated at the regular pay because no slip exists here.
    if (unrecordedEstimated.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "UNRECORDED_FY_MONTHS_ESTIMATED",
        message: `${unrecordedEstimated.length} employee(s) have FY months in service BEFORE go-live / their first slip here with no opening YTD; TDS estimates their salary at the current regular pay (net of LOP in the ledger) and PRESUMES the TDS for those months deducted at the average rate. Approval needs an acknowledgement for each; enter the opening YTD (pre-go-live salary and TDS, previous employer Form 12B) to replace the estimate`,
        count: unrecordedEstimated.length,
        employees: unrecordedEstimated.slice(0, 50),
      });
    }
    // Delta review (ERP-head decision 2026-11-05): EPF members whose EPS
    // eligibility no recorded fact decides -- treated as EPS members, listed for
    // HR to record the facts (approval review; a hard block when the tenant
    // setting eps_unrecorded_policy is "block").
    const epsUnrecorded = await statutoryRepo.epsUnrecordedEmployeeIdsByRunTx(tx, p.id, p.tenantId);
    if (epsUnrecorded.length > 0) {
      const noOf = new Map((await repo.listSlipsByRunTx(tx, p.id, p.tenantId)).map((sl) => [sl.employeeId, sl.employeeNo]));
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: EPS_ELIGIBILITY_UNRECORDED,
        message: `${epsUnrecorded.length} EPF member(s) have no recorded EPS eligibility (first EPF joining date, joining wage, joint option or EPS membership); they are treated as EPS members until it is recorded`,
        count: epsUnrecorded.length,
        employees: epsUnrecorded.slice(0, 50).map((id) => ({ employeeId: id, employeeNo: noOf.get(id) ?? null })),
      });
    }
    if (npsBaseDaMissing.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "ARREAR_NPS_BASE_DA_MISSING",
        message: `${npsBaseDaMissing.length} employee(s) are paid legacy arrears for months with no DA rate configured; the DA part of those arrears is not in the NPS base`,
        count: npsBaseDaMissing.length,
        employees: npsBaseDaMissing.slice(0, 50),
      });
    }
    // T-STAT F03: arrears the run did NOT raise, for payroll to review.
    if (retroOverdrawn.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "ARREARS_OVERDRAWN",
        message: `${retroOverdrawn.length} past month(s) were drawn above the pay now due (e.g. arrears already paid on top of a slip at the revised rate); reported only -- not recovered automatically`,
        count: retroOverdrawn.length,
        months: retroOverdrawn.slice(0, 200),
      });
    }
    if (retroNotDrawn.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "ARREARS_PERIOD_NOT_DRAWN",
        message: `${retroNotDrawn.length} employee(s) have revised months with no approved or disbursed slip; no arrears were raised for them (their own regular run pays the revised rate; raise a manual arrear if the month was paid outside the system)`,
        count: retroNotDrawn.length,
        employees: retroNotDrawn.slice(0, 50).map((e) => ({ employee: e.employee, periods: e.periods.slice(-24) })),
      });
    }
    if (retroSkipped.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "ARREARS_PERIOD_SKIPPED",
        message: `${retroSkipped.length} employee(s) have revised months drawn as a suspension / non-scale slip or covered by a multi-month manual arrear; settle those months by hand`,
        count: retroSkipped.length,
        employees: retroSkipped.slice(0, 50),
      });
    }
    if (s8LwfUnknown.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "LWF_RULE_UNKNOWN",
        message: `${s8LwfUnknown.length} employee(s) have no state of employment in HRMS, or their state has no Labour Welfare Fund rule, while LWF deduction is on; no LWF was deducted for them`,
        count: s8LwfUnknown.length,
        employees: s8LwfUnknown.slice(0, 50),
      });
    }
    if (ptStateUnknownEmployees.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "PT_STATE_UNKNOWN",
        message: `${ptStateUnknownEmployees.length} employee(s) have no state of employment in HRMS while the tenant has ${p.month} professional-tax slabs for more than one state; they were charged on the tenant-wide fallback slabs`,
        count: ptStateUnknownEmployees.length,
        employees: ptStateUnknownEmployees.slice(0, 50),
      });
    }
    if (ptGenderUnknownEmployees.length > 0) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "PT_GENDER_UNKNOWN",
        message: `${ptGenderUnknownEmployees.length} employee(s) have no usable gender in HRMS while ${p.month} professional-tax slabs are gender-specific; they were charged on the all-gender slabs only`,
        count: ptGenderUnknownEmployees.length,
        employees: ptGenderUnknownEmployees.slice(0, 50),
      });
    }
    if (!hraFloorConfigured) {
      await audit(tx, msg, "warning", "payroll_run", p.id, {
        code: "HRA_FLOOR_NOT_CONFIGURED",
        message: `no HRA minimum floor is configured for ${p.month}; government-scale HRA was paid at the plain slab`,
      });
    }
    await audit(tx, msg, "rebuild", "payroll_register", p.id);
  });
}

type PensionerRow = {
  id: string; ppo_no: string; full_name: string; date_of_birth: string;
  basic_pension_minor: string | number; commuted_pension_minor: string | number;
  commutation_date: string | null; medical_allowance_minor: string | number; tax_regime: string;
  /** Migration 0160: when pension began (s.192 estimate starts there); null == the whole FY. */
  pension_commencement_date: string | null;
};

/**
 * Every active pensioner of the DDO (or whole tenant when ddoCode is null).
 *
 * FORCE-RLS fix: this used to run inline as a bare `db.execute()` inside
 * processPensionRun, OUTSIDE any `db.transaction()`/`scopedRead()` -- and
 * critically BEFORE that function's own later `db.transaction()` block (which
 * exists only to persist slips/TDS, is correctly tenant-scoped already, and
 * is untouched by this fix). Under the NOBYPASSRLS `payroll_svc` role no
 * `app.tenant_id` GUC was ever set for this read, so the fail-closed RLS
 * policy on payroll.payroll_pensioners silently returned zero rows even for
 * a real, active pensioner -- every pensioner payroll run paid nobody.
 * Extracted into its own function (mirroring resolveDaRateBps/
 * resolveDdoDepartments above) so the caller can supply a real `tx` via
 * scopedRead, which sets the GUC before this reads.
 *
 * Safety net: zero pensioners tenant-wide (ddoCode null) is a plausible,
 * legitimate state (a tenant with no pensioners on this system yet) and does
 * NOT throw -- a naive "throw on empty" would be noisy false-positive churn
 * for that real case. A ddoCode that isn't even a registered DDO for this
 * tenant is a real input error and DOES throw, mirroring
 * resolveDdoDepartments's identical safety net immediately above.
 */
export async function resolvePensioners(tx: typeof db, tenantId: string, ddoCode: string | null): Promise<PensionerRow[]> {
  const rows = (await tx.execute(sql`
    SELECT id, ppo_no, full_name, date_of_birth::text AS date_of_birth,
           basic_pension_minor, commuted_pension_minor, commutation_date::text AS commutation_date,
           medical_allowance_minor, tax_regime, pension_commencement_date::text AS pension_commencement_date
    FROM payroll.payroll_pensioners
    WHERE tenant_id = ${tenantId}::uuid AND status = 'active'
      AND (${ddoCode}::varchar IS NULL OR ddo_code = ${ddoCode})
    ORDER BY ppo_no
  `)) as unknown as PensionerRow[];
  if (rows.length === 0 && ddoCode != null) {
    const ddo = (await tx.execute(sql`
      SELECT 1 FROM payroll.payroll_ddos WHERE tenant_id = ${tenantId}::uuid AND ddo_code = ${ddoCode} LIMIT 1
    `)) as unknown as Array<unknown>;
    if (ddo.length === 0) {
      throw new NonRetryableError(`DDO_NOT_FOUND: ddoCode ${ddoCode} is not a registered DDO for tenant ${tenantId}`);
    }
  }
  return rows;
}

/**
 * Pensioner payroll run: a distinct run type from salary. Computes monthly
 * pension (basic pension, DR on pension, additional pension by age band,
 * commutation restoration, medical allowance) for every active pensioner of the
 * DDO (or whole tenant when unscoped), persists a slip + statutory TDS per
 * pensioner, and rolls up run totals. GL posting (run.approved event) and the
 * bank-file are produced by the shared run lifecycle, so they are per-DDO too.
 */
async function processPensionRun(
  msg: { tenantId: string; actorId: string; correlationId: string },
  p: { id: string; tenantId: string; month: string; ddoCode: string | null },
): Promise<void> {
  // bug-fix (silent-DA-gap): same RLS-scoping fix as processPayrollRun's
  // daRateBps above -- the bare `db` this used to call with is RLS-blind on
  // payroll.dearness_allowance_rates and silently resolved every real,
  // configured rate to 0n, dropping Dearness Relief from pension gross entirely.
  const drRateBps = await scopedRead(async (tx) => { await lockDaRates(tx, p.tenantId, "shared"); return resolveDaRateBps(tx, p.tenantId, p.month); }); // DR shares the DA series
  const fyStart = Number(p.month.slice(5, 7)) >= 4 ? Number(p.month.slice(0, 4)) : Number(p.month.slice(0, 4)) - 1;
  // MEDIUM (payroll-calc audit): Sec 192 true-up, same monthIdxInFy/
  // monthsRemaining formula processPayrollRun uses -- pension is taxable as
  // salary (see computePension's own doc comment), so it earns the same
  // treatment.
  const monthIdxInFy = (Number(p.month.slice(5, 7)) - 4 + 12) % 12; // Apr=0..Mar=11
  const monthsRemaining = 12 - monthIdxInFy;

  const pensioners = await scopedRead((tx) => resolvePensioners(tx, p.tenantId, p.ddoCode));

  // M1: resume — skip pensioners already having a slip for this run.

  await db.transaction(async (tx) => {
    // UAT L2-N3: lock the run row for the whole computation pass and write only
    // into a run that is being (or has finished being) computed. A redelivered
    // runCreate for a run already approved or disbursed used to recompute it and
    // reset its status; approve/disburse take the same lock, so they also cannot
    // interleave with a pass in flight.
    const lockedRun = await repo.findRunByIdForUpdateTx(tx, p.id);
    if (lockedRun && !runAcceptsComputation(lockedRun.status)) {
      log.warn({ runId: p.id, status: lockedRun.status }, "payroll run computation skipped: run is no longer processing/computed");
      return;
    }
    // UAT L2-N3 review: the already-computed set is read AFTER the run lock, so
    // a pass that overlapped another one (visibility timeout exceeded) sees the
    // slips the first pass committed and skips those employees cleanly instead
    // of colliding with UNIQUE (tenant_id, run_id, employee_id).
    const alreadyComputed = new Set((await repo.listSlipsByRunTx(tx, p.id, p.tenantId)).map((s) => s.employeeId));
    // MEDIUM: batched YTD-TDS pre-fetch, reusing resolveTdsYtdMinorsTx as-is —
    // pensioner TDS rows live in the SAME statutory.payroll_tds table as the
    // salary path, keyed by employee_id = pensioner id and joined to
    // payroll.payroll_runs (pensioner runs included, same table, run_type=
    // 'pensioner'), so no new query shape is needed, only reuse. Mirrors the
    // PERF-021 batched-pre-fetch pattern processPayrollRun already uses.
    const pensionerIds = pensioners.filter((pen) => !alreadyComputed.has(pen.id)).map((pen) => pen.id);
    const tdsYtdByPensioner = await resolveTdsYtdMinorsTx(tx as unknown as typeof db, p.tenantId, pensionerIds, fyStart, p.month);
    // T-STAT review SF2: pension actually paid this FY (pensioner runs), for the s.192 estimate.
    const fyPaidByPensioner = await resolveFyPaidToDateTx(tx as unknown as typeof db, p.tenantId, pensionerIds, fyStart, p.month);

    for (const pen of pensioners) {
      if (alreadyComputed.has(pen.id)) continue;
      const regime: Regime = pen.tax_regime === "old" ? "old" : "new";
      // Pension is taxable as salary. Estimate annual taxable = annual gross
      // (basic + additional + DR + medical) less the std deduction baked into
      // the tax config, then spread evenly across the year. The commuted
      // portion withheld for restoration is NOT income, so tax is on full gross.
      const preview = computePension({
        basicPensionMinor: BigInt(pen.basic_pension_minor),
        drRateBps,
        commutedPensionMinor: BigInt(pen.commuted_pension_minor),
        commutationDate: pen.commutation_date,
        medicalAllowanceMinor: BigInt(pen.medical_allowance_minor),
        dateOfBirth: pen.date_of_birth,
        month: p.month,
      });
      // T-STAT review SF2 (s.192, as for salary): pension actually paid this FY +
      // the current pension for in-pension months with no slip here (from the
      // later of April and pension_commencement_date; none recorded == the
      // whole FY, the previous x12) + the months remaining incl. this one.
      // A pensioner who retired mid-year is no longer projected over 12 months.
      const paid = fyPaidByPensioner.get(pen.id) ?? { grossMinor: 0n, months: 0, recordedMonths: [] };
      const pensionUnrecorded = unrecordedFyMonthList(fyStart, p.month, pen.pension_commencement_date, paid.recordedMonths).length;
      const annualGross = pensionAnnualGrossEstimateMinor({
        currentGrossMinor: preview.grossMinor,
        fyPaid: paid,
        unrecordedMonths: pensionUnrecorded,
        monthsRemaining,
      });
      // DOM-008: was a third independently hardcoded std-deduction literal;
      // now sourced from the same payroll.tax_slab_config as the salary path
      // (domain.ts computeSlip) and fnf/domain.ts.
      // DOM-008 (completing #1117): resolved for this pensioner's own tenant.
      const stdDed = BigInt(stdDeduction(regime, fyStart, p.tenantId)) * 100n; // Sec 16 std deduction (paise)
      let annualTaxable = annualGross - stdDed;
      if (annualTaxable < 0n) annualTaxable = 0n;
      const annualTax = annualTaxFromTaxableMinor(annualTaxable, regime, fyStart, p.tenantId);
      // MEDIUM fix: Sec 192 true-up (round-half-up spread + full-residual
      // final month), reusing tax/engine.ts's trueUpTdsMinor -- was plain
      // truncating bigint division (comment claimed "rupee-rounded" but
      // wasn't) recomputed from scratch every month with no memory of TDS
      // already withheld. When DR rose mid-year, months before the rise were
      // under-withheld with nothing correcting it later; now each month's
      // withholding is trued up against what this pensioner has actually had
      // withheld so far this FY (tdsYtdByPensioner, from approved/disbursed
      // runs only — same M3 guard as the salary path).
      const tdsYtdMinor = tdsYtdByPensioner.get(pen.id) ?? 0n;
      // UAT T-PERIOD D-02b: the TDS for in-pension months with no slip here is
      // presumed at the average rate (as for salary), and TDS never exceeds the
      // pension left after commutation withholding.
      const pensionS192 = s192MonthlyTds({
        annualTaxMinor: annualTax, tdsDeductedMinor: tdsYtdMinor, monthsRemaining,
        presumedMonths: BigInt(pensionUnrecorded), fyMonths: BigInt(paid.months + pensionUnrecorded + Math.max(1, monthsRemaining)),
      });
      const pensionTdsCap = tdsCapForMonthMinor({ grossMinor: preview.grossMinor, otherDeductionsMinor: preview.totalDeductionsMinor });
      const tdsMinor = pensionS192.tdsMinor > pensionTdsCap ? pensionTdsCap : pensionS192.tdsMinor;

      const result = computePension({
        basicPensionMinor: BigInt(pen.basic_pension_minor),
        drRateBps,
        commutedPensionMinor: BigInt(pen.commuted_pension_minor),
        commutationDate: pen.commutation_date,
        medicalAllowanceMinor: BigInt(pen.medical_allowance_minor),
        dateOfBirth: pen.date_of_birth,
        month: p.month,
        tdsMinor,
      });

      const slipId = randomUUID();
      const allComps = [...result.earnings, ...result.deductions];
      await repo.insertSlip(tx, {
        id: slipId, tenantId: p.tenantId, runId: p.id,
        employeeId: pen.id, employeeNo: pen.ppo_no,
        basicMinor: result.basicPensionMinor, grossMinor: result.grossMinor,
        totalDeductionsMinor: result.totalDeductionsMinor, netPayMinor: result.netPayMinor,
        components: allComps.map((c) => ({ code: c.code, name: c.name, type: c.type, amountMinor: minorToWireNumber(c.amountMinor) })),
        tdsMinor: result.tdsMinor,
        status: result.netPayMinor < 0n ? "exception" : "computed",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      if (result.tdsMinor > 0n) {
        await statutoryRepo.insertTds(tx, {
          id: randomUUID(), tenantId: p.tenantId, slipId, employeeId: pen.id,
          runId: p.id, annualBasicMinor: result.basicPensionMinor * 12n,
          taxableMinor: annualTaxable,
          tdsMinor: result.tdsMinor, currency: "INR", period: p.month,
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      }
    }

    const allSlips = await repo.listSlipsByRunTx(tx, p.id, p.tenantId);
    const runGross = allSlips.reduce((s, sl) => s + sl.grossMinor, 0n);
    const runNet = allSlips.reduce((s, sl) => s + sl.netPayMinor, 0n);
    await repo.updateRun(tx, p.id, {
      totalGrossMinor: runGross, totalNetMinor: runNet,
      status: "computed", updatedBy: msg.actorId, // UAT L2-N3: see processPayrollRun
    });
  });
}

/**
 * S8 seams: the optional computeAndInsertSlip params for one run employee. Returns {} (nothing added to the
 * call) unless the employee has a PF-basis row, or the matching tenant flag is on and the seam applies.
 */
function s8SeamParams(
  emp: { id: string; employeeNo?: string | null; stateCode?: string | null },
  month: string,
  pfBasisRows: Awaited<ReturnType<typeof pfWageBasisRowsByEmployee>>,
  lwfRules: Awaited<ReturnType<typeof lwfRulesByState>> | null,
  esiCovered: Awaited<ReturnType<typeof esiCoveredMonthsByEmployee>> | null,
  lwfApplied: ReadonlySet<string>,
  lwfUnknown: string[],
) {
  const out: { pfWageBasis?: PfWageBasis; lwf?: { employeeMinor: bigint; employerMinor: bigint; stateCode: string; frequency: string }; esiContinuation?: boolean } = {};
  if (pfWageBasisFor(pfBasisRows.get(emp.id), month) === "actual") out.pfWageBasis = "actual";
  const state = emp.stateCode?.trim().toUpperCase();
  const rule = lwfRules && state ? lwfRules.get(state) : undefined;
  if (lwfRules && (!state || !rule)) lwfUnknown.push(emp.employeeNo ?? emp.id);
  const due = lwfApplied.has(emp.id) ? null : lwfDueForMonth(rule, month);
  if (due && rule && state) out.lwf = { ...due, stateCode: state, frequency: rule.frequency };
  if (esiCovered && esiContinuesInPeriod(month, esiCovered.get(emp.id))) out.esiContinuation = true;
  return out;
}

export async function computeAndInsertSlip(
  tx: Parameters<typeof repo.insertSlip>[0],
  msg: { actorId: string },
  params: {
    runId: string; tenantId: string; employeeId: string; employeeNo: string;
    basicMinor: bigint; month: string; pensionScheme?: PensionScheme;
    statutoryPf?: boolean; statutoryEsi?: boolean; statutoryNps?: boolean;
    /** DOM-008: effective-dated PF/ESI/80C/80D config; omit for DEFAULT_STATUTORY_CONFIG (pre-DOM-008 hardcoded values). */
    statutoryConfig?: StatutoryConfig;
    daRateBps?: bigint; cityClass?: CityClass; ptMinor?: bigint;
    taxRegime?: "old" | "new"; fyStartYear?: number;
    tdsYtdMinor?: bigint; monthsRemaining?: number; protectedNetFloorMinor?: bigint;
    /** UAT T-PERIOD D-02b: share of gross the deductions (TDS included) may take, bps. */
    maxDeductionShareBps?: number;
    /** PR #2459 review B2: presumed months used, and whether this is the last FY / separation month. */
    tdsFlags?: { presumedMonths: number; finalMonth: boolean };
    /** Delta review SF1: fyPaidToDate.unrecordedMonths is final (see SlipInput). */
    presumedMonthsAuthoritative?: boolean;
    /** T-STAT F02: salary actually paid earlier in the FY (s.192 estimate). */
    fyPaidToDate?: { grossMinor: bigint; months: number };
    /** T-STAT M-NPS: Basic + DA part of the arrears on this slip. */
    arrearPensionBaseMinor?: bigint;
    /** T-STAT M-PT-BASIS: month PT from the monthly salary (gross less LOP); replaces ptMinor. */
    ptForSalaryMinor?: (monthlySalaryMinor: bigint) => bigint;
    declaration?: { rentPaidAnnualMinor?: bigint; ded80cMinor?: bigint; ded80dMinor?: bigint; otherDedMinor?: bigint; prevEmployerSalaryMinor?: bigint; otherSourcesIncomeMinor?: bigint; perquisitesMinor?: bigint };
    rawComponents?: RawComponent[];
    components?: Array<{ code: string; name: string; type: "earning" | "deduction"; amountMinor: bigint; lopDays?: number; daysInMonth?: number; notInServiceDays?: number }>;
    /** FR 53 suspension pay lines (subsistence.ts); omitted for everyone else. */
    earningsOverride?: EarningsOverride;
    /** FR 53: this slip is a suspended employee's (skips an all-zero PF row for a GPF/NPS member). */
    suspended?: boolean;
    /** PAY-PROFILES: computation profile; omitted == govt_scale. */
    payProfile?: SlipPayProfile;
    /** PAY-PROFILES: HRA minimum floor for the employee's city class (paise); omitted == none. */
    hraFloorMinor?: bigint;
    /** PAY-PROFILES: inputs the profile used, persisted on the slip for audit/F&F. */
    profileSnapshot?: Record<string, unknown>;
    /** Review SF1: EPF membership facts + joining date for EPS eligibility; omitted = EPS-eligible (legacy). */
    epfFacts?: EpsMembershipFacts;
    dateOfJoining?: string;
    /** S8 SEAM 1: omitted == "ceiling" (today). */
    pfWageBasis?: PfWageBasis;
    /** S8 SEAM 2: LWF due this month for this employee (flag on); omitted == none. */
    lwf?: { employeeMinor: bigint; employerMinor: bigint; stateCode: string; frequency: string };
    /** S8 SEAM 3: covered earlier in this ESI contribution period (flag on); omitted == false. */
    esiContinuation?: boolean;
    /** S8 G1: the CTC template used and the employer-side figures of a ctc_contract slip; omitted for every other profile. */
    ctcSlip?: { templateId: string; templateVersion: number; gratuityProvisionMinor: bigint };
  },
): Promise<SlipResult> {
  // DOM-008: same config passed to computeSlip, reused below so the
  // persisted audit-trail rows (payrollPf/payrollEsi percentage columns,
  // ESI employer amount) reflect the config actually used for this slip
  // instead of a second, independently hardcoded literal.
  const statutoryConfig = params.statutoryConfig ?? DEFAULT_STATUTORY_CONFIG;
  // Review SF1 + delta blocker: EPS eligibility (EPS 1995 para 6A) from the
  // recorded EPF membership facts only -- never this month's wage. Unknown ->
  // EPS member, flagged on the PF row (eps_basis = default) for the run warning.
  const epsDecision = params.epfFacts && params.dateOfJoining
    ? epsEligibility(params.epfFacts, params.dateOfJoining)
    : null;
  const epsEligible = epsDecision?.eligible ?? true;
  const result = computeSlip({
    epsEligible,
    basicMinor: params.basicMinor,
    daRateBps: params.daRateBps ?? 0n,
    cityClass: params.cityClass ?? "X",
    ptMinor: params.ptMinor ?? 0n,
    taxRegime: params.taxRegime ?? "new",
    fyStartYear: params.fyStartYear ?? 2025,
    // DOM-008 (completing #1117): resolve payroll.tax_slab_config for this
    // employee's own tenant, same tenant-first/platform-default-fallback
    // resolution engine.ts's getTaxConfig() already does for statutoryConfig.
    taxTenantId: params.tenantId,
    ...(params.tdsYtdMinor != null ? { tdsYtdMinor: params.tdsYtdMinor } : {}),
    ...(params.monthsRemaining != null ? { monthsRemaining: params.monthsRemaining } : {}),
    ...(params.fyPaidToDate ? { fyPaidToDate: params.fyPaidToDate } : {}),
    ...(params.presumedMonthsAuthoritative ? { presumedMonthsAuthoritative: true } : {}),
    ...(params.arrearPensionBaseMinor != null ? { arrearPensionBaseMinor: params.arrearPensionBaseMinor } : {}),
    ...(params.ptForSalaryMinor ? { ptForSalaryMinor: params.ptForSalaryMinor } : {}),
    ...(params.protectedNetFloorMinor != null ? { protectedNetFloorMinor: params.protectedNetFloorMinor } : {}),
    ...(params.maxDeductionShareBps != null ? { maxDeductionShareBps: params.maxDeductionShareBps } : {}),
    ...(params.declaration ? { declaration: params.declaration } : {}),
    ...(params.statutoryConfig ? { statutoryConfig: params.statutoryConfig } : {}),
    rawComponents: params.rawComponents ?? [],
    components: params.components ?? [],
    pensionScheme: params.pensionScheme ?? "NPS",
    ...(params.statutoryPf != null ? { statutoryPf: params.statutoryPf } : {}),
    ...(params.statutoryEsi != null ? { statutoryEsi: params.statutoryEsi } : {}),
    ...(params.statutoryNps != null ? { statutoryNps: params.statutoryNps } : {}),
    ...(params.earningsOverride ? { earningsOverride: params.earningsOverride } : {}),
    ...(params.payProfile ? { payProfile: params.payProfile } : {}),
    ...(params.hraFloorMinor != null ? { hraFloorMinor: params.hraFloorMinor } : {}),
    ...(params.pfWageBasis === "actual" ? { pfWageBasis: "actual" as const } : {}),
    ...(params.lwf ? { lwf: { employeeMinor: params.lwf.employeeMinor, employerMinor: params.lwf.employerMinor } } : {}),
    ...(params.esiContinuation ? { esiContinuation: true } : {}),
  });
  const slipId = randomUUID();
  const pfApplied = result.pfEmployeeMinor > 0n || result.pfEmployerMinor > 0n;
  // The pension base computeSlip applied the GPF / NPS / EPF percentages to
  // (domain.ts `pensionBase`): Basic + DA, or the FR 53 suspension-adjusted base.
  const pensionBaseMinor = params.earningsOverride ? params.earningsOverride.pensionBaseMinor : params.basicMinor + result.daMinor;
  // UAT b18 D6: the EPF wage this slip's PF was actually computed on --
  // min(Basic + DA, PF wage ceiling), the same figure computeSlip applied the
  // 12% to (it used to store the uncapped Basic + DA). With it, the employer-
  // only EDLI / admin charges (D5). Only meaningful when PF applied.
  const epfCharges = epfEmployerCharges(pensionBaseMinor, statutoryConfig, params.pfWageBasis === "actual" ? "actual" : "ceiling");
  const pfWageMinor = pfApplied ? epfCharges.pfWageMinor : null;
  const allComps = [...result.earnings, ...result.deductions];
  await repo.insertSlip(tx, {
    id: slipId, tenantId: params.tenantId, runId: params.runId,
    employeeId: params.employeeId, employeeNo: params.employeeNo,
    basicMinor: params.basicMinor, grossMinor: result.grossMinor,
    totalDeductionsMinor: result.totalDeductionsMinor, netPayMinor: result.netPayMinor,
    components: allComps.map((c) => ({
      code: c.code, name: c.name, type: c.type, amountMinor: minorToWireNumber(c.amountMinor),
      // UAT L2-N5: the LOP line keeps its days (read back by the arrears payable share).
      ...(c.lopDays != null && c.daysInMonth != null ? { lopDays: c.lopDays, daysInMonth: c.daysInMonth } : {}),
      ...(c.notInServiceDays != null && c.notInServiceDays > 0 ? { notInServiceDays: c.notInServiceDays } : {}),
    })),
    pfEmployeeMinor: result.pfEmployeeMinor, pfEmployerMinor: result.pfEmployerMinor,
    gpfMinor: result.gpfMinor, npsEmployeeMinor: result.npsEmployeeMinor, npsEmployerMinor: result.npsEmployerMinor,
    esiMinor: result.esiMinor, tdsMinor: result.tdsMinor,
    status: result.negativeNet ? "exception" : "computed",
    // PR #2459 review B2: what the approver must see (approval-review).
    tdsPresumedMonths: params.tdsFlags?.presumedMonths ?? 0,
    tdsExcessMinor: result.tdsExcessMinor,
    tdsShortfallMinor: result.tdsShortfallMinor,
    tdsShortfallFinal: result.tdsShortfallMinor > 0n && params.tdsFlags?.finalMonth === true,
    recoveryDeferredMinor: result.recoveryCarryForwardMinor,
    payProfile: params.payProfile?.kind ?? "govt_scale",
    profileSnapshot: params.ctcSlip && params.profileSnapshot
      ? { ...params.profileSnapshot, ctcBooked: { employerPfMinor: result.pfEmployerMinor.toString(), employerEsiMinor: result.esiEmployerMinor.toString() } }
      : params.profileSnapshot ?? null,
    pfWageMinor,
    ...(params.ctcSlip ? {
      ctcTemplateId: params.ctcSlip.templateId, ctcTemplateVersion: params.ctcSlip.templateVersion,
      // the ESI the engine actually booked (whole gross incl. one-offs, esiContinuation), never the solver's prediction
      employerEsiMinor: result.esiEmployerMinor, gratuityProvisionMinor: params.ctcSlip.gratuityProvisionMinor,
    } : {}),
    createdBy: msg.actorId, updatedBy: msg.actorId,
  });
  // S8 SEAM 2: the LWF amounts applied (employee deduction + employer share) for the liability register.
  if (params.lwf && result.lwfEmployeeMinor != null && result.lwfEmployerMinor != null) {
    await insertLwfLedger(tx as unknown as typeof db, {
      tenantId: params.tenantId, slipId, runId: params.runId, employeeId: params.employeeId,
      stateCode: params.lwf.stateCode, period: params.month, frequency: params.lwf.frequency,
      employeeMinor: result.lwfEmployeeMinor, employerMinor: result.lwfEmployerMinor,
    });
  }
  if (result.gpfMinor > 0n) {
    await statutoryRepo.insertGpf(tx, {
      id: randomUUID(), tenantId: params.tenantId, slipId, employeeId: params.employeeId,
      runId: params.runId, basicMinor: params.basicMinor,
      contribPct: "10", empContribMinor: result.gpfMinor,
      currency: "INR", period: params.month,
      createdBy: msg.actorId, updatedBy: msg.actorId,
    });
  } else if (result.npsEmployeeMinor > 0n) {
    await statutoryRepo.insertNps(tx, {
      id: randomUUID(), tenantId: params.tenantId, slipId, employeeId: params.employeeId,
      runId: params.runId, basicMinor: params.basicMinor,
      // GAP-PAYROLL-STATUTORY-NPS-05: the base the 10% / 14% were applied to
      // (basicMinor above is Basic only), so a ledger row can be checked by eye.
      // T-STAT M-NPS: including the Basic + DA part of arrears on the slip.
      pensionBaseMinor: result.npsPensionBaseMinor,
      // UAT b18 D1: UPS members are on the same PRAN / CRA ledger with the UPS Government share.
      empContribPct: "10", erContribPct: params.pensionScheme === "UPS" ? "10" : "14",
      empContribMinor: result.npsEmployeeMinor, erContribMinor: result.npsEmployerMinor,
      currency: "INR", period: params.month,
      createdBy: msg.actorId, updatedBy: msg.actorId,
    });
    // UAT b18 (ERP-head decision 2026-11-05): the Government 8.5% UPS POOL
    // share is its own statutory row, not part of the individual 10% above.
    const poolMinor = params.pensionScheme === "UPS" ? upsPoolShareMinor(result.npsPensionBaseMinor) : 0n;
    if (poolMinor > 0n) {
      await statutoryRepo.insertUpsPool(tx, {
        id: randomUUID(), tenantId: params.tenantId, slipId, employeeId: params.employeeId, runId: params.runId,
        pensionBaseMinor: result.npsPensionBaseMinor, contribPct: "8.5", contribMinor: poolMinor,
        currency: "INR", period: params.month, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
    }
  } else if ((params.pensionScheme ?? "NPS") === "EPF" || params.payProfile?.kind === "consolidated_contract") {
    // T-STAT M-ZERO (F06): only an EPF member gets an EPF row. A GPF / NPS
    // member with a zero contribution (no basic pay in HRMS, or an FR 53 full
    // suspension) used to get an all-zero EPF row that fed the ECR.
    await statutoryRepo.insertPf(tx, {
      id: randomUUID(), tenantId: params.tenantId, slipId, employeeId: params.employeeId,
      runId: params.runId, basicMinor: params.basicMinor,
      // DOM-008: reflect the config actually used (was hardcoded "12"/"12" —
      // the gap this closes is exactly that these percentage columns were
      // written but never sourced from anything configurable).
      empContribPct: String(statutoryConfig.pfRatePct), erContribPct: String(statutoryConfig.pfRatePct),
      empContribMinor: result.pfEmployeeMinor, erContribMinor: result.pfEmployerMinor,
      epsContribMinor: result.epsMinor, epfErContribMinor: result.epfEmployerMinor,
      // UAT b18 D5 / D6: wages used and the employer EDLI (A/c 21) and admin
      // (A/c 2) charges. Zero when no PF applied (an all-zero row).
      epfWageMinor: pfApplied ? epfCharges.pfWageMinor : 0n,
      // Review SF1: 0 for a member who is not EPS-eligible (EPS 0, all 12% to A/c 1).
      epsWageMinor: pfApplied && epsEligible ? (pensionBaseMinor > EPS_WAGE_CEILING_MINOR ? EPS_WAGE_CEILING_MINOR : pensionBaseMinor) : 0n,
      // Delta review: how eligibility was decided (null = caller passed no facts).
      epsBasis: epsDecision ? (epsDecision.recorded ? "recorded" : "default") : null,
      edliWageMinor: pfApplied ? epfCharges.edliWageMinor : 0n,
      edliContribMinor: pfApplied ? epfCharges.edliMinor : 0n,
      epfAdminMinor: pfApplied ? epfCharges.epfAdminMinor : 0n,
      currency: "INR", period: params.month,
      createdBy: msg.actorId, updatedBy: msg.actorId,
    });
  }
  if (result.esiMinor > 0n) {
    await statutoryRepo.insertEsi(tx, {
      id: randomUUID(), tenantId: params.tenantId, slipId, employeeId: params.employeeId,
      runId: params.runId, grossMinor: result.grossMinor,
      empContribMinor: result.esiMinor,
      // DOM-008: was a second, independently hardcoded 325n (3.25%) — now the
      // same config value computeSlip used for esiEmployerMinor, so a tenant
      // override changes this persisted audit amount too, not just the slip.
      // DOM-020: was recomputed here without roundRupee() (computeSlip's
      // esiEmployerMinor does round), diverging from the slip for most gross
      // amounts — persist the slip's own rounded figure instead of
      // recomputing it, so the audit row can never disagree with the slip.
      erContribMinor: result.esiEmployerMinor,
      currency: "INR", period: params.month,
      createdBy: msg.actorId, updatedBy: msg.actorId,
    });
  }
  await statutoryRepo.insertTds(tx, {
    id: randomUUID(), tenantId: params.tenantId, slipId, employeeId: params.employeeId,
    runId: params.runId, annualBasicMinor: params.basicMinor * 12n,
    taxableMinor: result.annualTaxableMinor,
    tdsMinor: result.tdsMinor, currency: "INR", period: params.month,
    createdBy: msg.actorId, updatedBy: msg.actorId,
  });
  return result;
}

/**
 * UAT P3 b19 D-16: terminal outcome of a run-create command whose run number
 * the tenant already used -- the message is marked processed and a failure
 * audit record says why the requested run was never created.
 */
async function recordDuplicateRunNo(
  msg: { messageId: string; tenantId: string; actorId: string; correlationId: string },
  p: { id: string; runNo: string; month: string; runType?: string; ddoCode?: string },
): Promise<void> {
  log.warn({ messageId: msg.messageId, runId: p.id, runNo: p.runNo }, "payroll run not created: duplicate run number");
  await db.transaction(async (tx) => {
    if (!(await markProcessed(tx, msg.messageId))) return;
    await enqueue(tx, {
      topic: AUDIT, eventType: AUDIT,
      tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
      payload: {
        service: "payroll", action: "create", resourceType: "payroll_run", resourceId: p.id, outcome: "failure",
        code: DUPLICATE_RUN_NO, message: duplicateRunNoMessage(p.runNo),
        runNo: p.runNo, month: p.month, runType: p.runType ?? "regular", ddoCode: p.ddoCode ?? null,
      },
    });
  });
}

// Exported (round2 concurrency fix) so commands.ts's createRun can record
// the same "create" audit event synchronously, from its own transaction,
// for a regular run — see that function's doc comment.
/** M9: store one stage of the run's export journal and audit it (the audit row is only written when a journal was actually added). */
export async function storeAndAuditJournal(
  tx: Parameters<typeof enqueue>[0],
  msg: { tenantId: string; actorId: string; correlationId: string },
  j: { runId: string; month: string; stage: "accrual" | "disbursement" | "reversal"; postingDate: string; lines: JournalLine[]; voucherSuffix?: string },
): Promise<void> {
  const voucherNo = journalVoucherNo(j.stage, { id: j.runId, month: j.month }, j.voucherSuffix);
  const stored = await storeJournalTx(tx as never, {
    tenantId: msg.tenantId, actorId: msg.actorId, runId: j.runId, stage: j.stage, voucherNo, postingDate: j.postingDate, month: j.month, lines: j.lines,
  });
  if (!stored) return;
  await audit(tx, msg, "journal_exported", "payroll_run", j.runId, {
    stage: j.stage, voucherNo, postingDate: j.postingDate, lineCount: j.lines.length,
    totalDebitMinor: j.lines.reduce((a, l) => a + l.debitMinor, 0n).toString(),
  });
}

export async function audit(
  tx: Parameters<typeof enqueue>[0],
  msg: { tenantId: string; actorId: string; correlationId: string },
  action: string,
  resourceType: string,
  resourceId: string,
  // b3 gap batch (OFF-CYCLE-04 / REIMBURSEMENTS-02): optional extra fields
  // (e.g. the decision reason, newValue) merged into the audit payload,
  // which audit-service stores verbatim. Omitted -> payload unchanged.
  details?: Record<string, unknown>,
): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT, eventType: AUDIT,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { ...(details ?? {}), service: "payroll", action, resourceType, resourceId, outcome: "success" },
  });
}
