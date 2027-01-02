/**
 * Pure advance policy: eligibility, the recovery schedule (principal instalments first, then interest
 * instalments), the foreclosure quote. No DB access, so the route pre-check and the row-locked consumer
 * re-check evaluate exactly the same arithmetic. Money is bigint paise throughout.
 */
import { divRoundHalfUp } from "../../shared/money.js";
import { decideCombinedEmiCap } from "../loans/policy.js";
import type { AdvanceTypeRule } from "./type-rules.js";

/** "2026-09" + 3 -> "2026-12". */
export function addMonths(period: string, n: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m || !PERIOD_RE.test(period)) throw new RangeError(`period must be YYYY-MM, got '${period}'`);
  const idx = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The Asia/Kolkata calendar month, YYYY-MM. */
export function currentPeriodIst(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(now);
}

/** Monthly interest on a principal balance: balance x annual bps / 12 / 10,000, rounded half-up. */
export function monthlyInterestMinor(balanceMinor: bigint, rateBps: number): bigint {
  if (rateBps <= 0 || balanceMinor <= 0n) return 0n;
  return divRoundHalfUp(balanceMinor * BigInt(rateBps), 120_000n);
}

export interface EligibilityInput {
  rule: AdvanceTypeRule;
  requestedMinor: bigint;
  principalInstalments: number;
  /** The employee's basic pay per month, paise; null when HRMS could not supply it. */
  basicPayMinor: bigint | null;
  /** Active advances of THIS type the employee already holds (applied / sanctioned / disbursed). */
  activeSameType: number;
  /** Monthly recovery already committed: flat-loan EMIs plus other active advances' principal instalments. */
  existingMonthlyMinor: bigint;
  /** The employee's last computed gross, paise; null = no payroll history (cap is then not applied). */
  grossMinor: bigint | null;
}

export type EligibilityCode =
  | "TYPE_INACTIVE" | "BASIC_PAY_UNAVAILABLE" | "EXCEEDS_SANCTION_LIMIT" | "TOO_MANY_INSTALMENTS"
  | "ACTIVE_ADVANCE_EXISTS" | "COMBINED_RECOVERY_CAP_EXCEEDED";

export interface EligibilityResult {
  eligible: boolean;
  /** The most that may be sanctioned for this employee and type (paise), null = no limit applies. */
  maxEligibleMinor: bigint | null;
  issues: Array<{ code: EligibilityCode; message: string }>;
}

/** The sanction ceiling for a type: the lower of the absolute cap and the basic-pay multiple. */
export function maxEligibleMinor(rule: AdvanceTypeRule, basicPayMinor: bigint | null): bigint | null {
  const caps: bigint[] = [];
  if (rule.maxPrincipalMinor !== null) caps.push(rule.maxPrincipalMinor);
  if (rule.maxBasicMultiple !== null && basicPayMinor !== null) caps.push(basicPayMinor * BigInt(rule.maxBasicMultiple));
  if (caps.length === 0) return null;
  return caps.reduce((a, b) => (a < b ? a : b));
}

export function checkAdvanceEligibility(i: EligibilityInput): EligibilityResult {
  const issues: EligibilityResult["issues"] = [];
  if (!i.rule.active) issues.push({ code: "TYPE_INACTIVE", message: `${i.rule.name} is not open for applications` });
  if (i.rule.maxBasicMultiple !== null && i.basicPayMinor === null) {
    issues.push({ code: "BASIC_PAY_UNAVAILABLE", message: "basic pay could not be read from HRMS, so the pay-linked limit cannot be checked" });
  }
  const max = maxEligibleMinor(i.rule, i.basicPayMinor);
  if (max !== null && i.requestedMinor > max) {
    issues.push({ code: "EXCEEDS_SANCTION_LIMIT", message: `requested ${i.requestedMinor} paise exceeds the ${i.rule.name} limit of ${max} paise for this employee` });
  }
  if (i.principalInstalments > i.rule.maxPrincipalInstalments) {
    issues.push({ code: "TOO_MANY_INSTALMENTS", message: `${i.principalInstalments} instalments exceeds the maximum of ${i.rule.maxPrincipalInstalments} for ${i.rule.name}` });
  }
  if (i.rule.oneActivePerType && i.activeSameType > 0) {
    issues.push({ code: "ACTIVE_ADVANCE_EXISTS", message: `the employee already holds an active ${i.rule.name}` });
  }
  const newMonthly = ceilDiv(i.requestedMinor, BigInt(Math.max(1, i.principalInstalments)));
  const cap = decideCombinedEmiCap(i.existingMonthlyMinor, newMonthly, i.grossMinor);
  if (!cap.allowed) {
    issues.push({ code: "COMBINED_RECOVERY_CAP_EXCEEDED", message: `combined monthly recovery ${cap.combinedEmiMinor} paise would exceed the cap of ${cap.capMinor} paise (placeholder share of last gross, see loans/policy.ts)` });
  }
  return { eligible: issues.length === 0, maxEligibleMinor: max, issues };
}

export function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

export interface ScheduleRow {
  seq: number;
  kind: "principal" | "interest";
  duePeriod: string;
  amountMinor: bigint;
  /** Interest accrued during this month on the opening balance (principal rows of an interest-bearing type). */
  interestAccruedMinor: bigint;
}

/**
 * Recovery schedule: `principalInstalments` equal principal instalments (the last absorbs the rounding
 * remainder), interest accruing monthly on the reducing balance, then the accumulated interest recovered in
 * `interestInstalments` equal instalments AFTER the principal is cleared (CCS Rules shape). Interest-free
 * types get principal rows only. Every row is > 0 paise.
 */
export function buildSchedule(p: {
  principalMinor: bigint; rateBps: number; principalInstalments: number; interestInstalments: number; firstPeriod: string;
}): ScheduleRow[] {
  if (p.rateBps > 0 && p.interestInstalments < 1) throw new RangeError("an interest-bearing advance needs at least one interest instalment");
  const n = BigInt(p.principalInstalments);
  if (p.principalInstalments < 1 || p.principalMinor < n) {
    throw new RangeError("principal must be at least one paisa per instalment");
  }
  const base = p.principalMinor / n;
  const rows: ScheduleRow[] = [];
  let balance = p.principalMinor;
  let totalInterest = 0n;
  for (let i = 0; i < p.principalInstalments; i++) {
    const amount = i === p.principalInstalments - 1 ? balance : base;
    const accrued = monthlyInterestMinor(balance, p.rateBps);
    totalInterest += accrued;
    rows.push({ seq: i + 1, kind: "principal", duePeriod: addMonths(p.firstPeriod, i), amountMinor: amount, interestAccruedMinor: accrued });
    balance -= amount;
  }
  if (totalInterest > 0n && p.interestInstalments > 0) {
    const m = BigInt(p.interestInstalments) < totalInterest ? BigInt(p.interestInstalments) : totalInterest;
    const each = totalInterest / m;
    let left = totalInterest;
    for (let j = 0; j < Number(m); j++) {
      const amount = j === Number(m) - 1 ? left : each;
      rows.push({ seq: p.principalInstalments + j + 1, kind: "interest", duePeriod: addMonths(p.firstPeriod, p.principalInstalments + j), amountMinor: amount, interestAccruedMinor: 0n });
      left -= amount;
    }
  }
  return rows;
}

/**
 * What it takes to close an advance now: the principal still outstanding, plus interest accrued and not yet
 * recovered, plus one month's interest on the outstanding principal (the month in progress).
 */
export function foreclosureQuote(a: {
  principalOutstandingMinor: bigint; interestAccruedMinor: bigint; interestRecoveredMinor: bigint; rateBps: number;
}): { principalMinor: bigint; interestMinor: bigint; totalMinor: bigint } {
  const unpaid = a.interestAccruedMinor > a.interestRecoveredMinor ? a.interestAccruedMinor - a.interestRecoveredMinor : 0n;
  const interestMinor = unpaid + monthlyInterestMinor(a.principalOutstandingMinor, a.rateBps);
  return { principalMinor: a.principalOutstandingMinor, interestMinor, totalMinor: a.principalOutstandingMinor + interestMinor };
}

/**
 * Maker-checker on sanction: the officer who FILED the application, and the employee it is FOR, may not
 * sanction it. `actorEmployeeId` is the caller's own hrms employee id (null when the caller is not an
 * employee, e.g. a payroll officer with no employee record).
 */
/**
 * Segregation of duties on disbursal: neither the officer who filed the advance, nor the officer who sanctioned it,
 * nor the employee it is for, may release the money.
 */
export function decideDisburse(
  adv: { appliedBy: string; sanctionedBy: string | null; employeeId: string },
  actorId: string,
  actorEmployeeId: string | null,
): { allowed: true } | { allowed: false; code: "SELF_DISBURSE_FORBIDDEN"; message: string } {
  if (adv.appliedBy === actorId || adv.sanctionedBy === actorId || (actorEmployeeId !== null && actorEmployeeId === adv.employeeId)) {
    return { allowed: false, code: "SELF_DISBURSE_FORBIDDEN", message: "an advance must be disbursed by an officer other than the filer, the sanctioner and the beneficiary" };
  }
  return { allowed: true };
}

export function decideSanction(
  adv: { status: string; appliedBy: string; employeeId: string },
  actorId: string,
  actorEmployeeId: string | null,
): { allowed: true } | { allowed: false; status: 403 | 409; code: "SELF_SANCTION_FORBIDDEN" | "ADVANCE_NOT_SANCTIONABLE"; message: string } {
  if (adv.appliedBy === actorId || (actorEmployeeId !== null && actorEmployeeId === adv.employeeId)) {
    return { allowed: false, status: 403, code: "SELF_SANCTION_FORBIDDEN", message: "an advance must be sanctioned by someone other than the applicant" };
  }
  if (adv.status !== "applied") {
    return { allowed: false, status: 409, code: "ADVANCE_NOT_SANCTIONABLE", message: `advance in status '${adv.status}' cannot be sanctioned` };
  }
  return { allowed: true };
}
