/**
 * CivitasOne HRMS — Leave Rules Engine
 * Configurable rules for different employee types (Permanent/Contractual/Deputation)
 * Validates: balance, eligibility, holidays, sandwich, prefix/suffix, max continuous
 */

import { eq, and, gte, lte } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { hrmsHolidays } from "../holidays/schema.js";
import { findTenantLeavePolicy } from "./repo.js";
import { leaveEmployeeTypeCandidates } from "./employee-type-alias.js";
import type { LeavePolicyRuleRow } from "./policy-schema.js";
import { dayPartUnits, type LeaveDayPart } from "./domain.js";

// ─── Types ──────────────────────────────────────────────────────────────────

export type EmployeeType = "permanent" | "temporary" | "contract" | "deputation";

export type LeaveCategory = "CL" | "EL" | "HPL" | "COML" | "ML" | "PL" | "CCL" | "SL" | "SCL" | "CO";

export interface LeavePolicy {
  code: LeaveCategory;
  name: string;
  maxDaysPerYear: number;
  carryForward: boolean;
  maxAccumulation: number;
  encashable: boolean;
  countMethod: "calendar" | "working_days";
  maxContinuousDays: number;
  minServiceYears: number;
  applicableTo: EmployeeType[];
  prefixSuffixRule: boolean;
  sandwichRule: boolean;
}

export interface LeaveValidationInput {
  employeeType: EmployeeType;
  leaveCode: LeaveCategory;
  fromDate: string;       // YYYY-MM-DD
  toDate: string;         // YYYY-MM-DD
  daysApplied: number;
  currentBalance: number;
  totalAccumulated: number;
  serviceStartDate: string;
  tenantId: string;
  isOnProbation: boolean;
  gender?: "male" | "female" | "other";
  childrenCount?: number;
  /**
   * DOM-009: the leave type's row id, used to look up the tenant's
   * admin-configured policy (hrms_leave_policy_rules) for this leave type +
   * employee type. When omitted (or when the tenant has no matching row),
   * validation falls back to the platform default catalog below, preserving
   * prior hardcoded-only behavior.
   */
  leaveTypeId?: string;
  /**
   * DOM-009: the employee's own raw employeeType string, as stored on their
   * record — this is what an HR admin actually picks when configuring a
   * policy row via policy-admin-routes.ts, and it may use different
   * vocabulary than the narrower `employeeType` bucket above (e.g.
   * "contractual" vs "contract"). Used only to match the tenant policy row;
   * defaults to `employeeType` when omitted.
   */
  rawEmployeeType?: string;
  /**
   * GAP-HR-LEAVE-APPLY-05: 'first_half' | 'second_half' | 'short_leave' makes
   * this a 0.5-day request on a single working day. Omitted / 'full' keeps the
   * whole-day calculation untouched. The tenant switch is enforced by the
   * caller (routes.ts) -- this engine only enforces the calendar rules.
   */
  dayPart?: LeaveDayPart;
  /**
   * S8-G3: resolve the rule from the tenant's rows instead of the hard-coded catalogue gate.
   * Set ONLY when the tenant has switched `custom_leave_rules_enabled` on; undefined/false keeps
   * the engine byte-for-byte as it was (proved by rules-engine-flag-off-parity.test.ts).
   * Resolution order: tenant rule for (type, employee type) -> built-in default for the type's
   * `systemCode` (if any) -> NO_LEAVE_RULE. In this mode `leaveCode` is the tenant's own code and
   * the built-in behaviours (CL half-day, ML/PL/CCL gender checks, probation-CL) key on `systemCode`.
   */
  customRules?: boolean;
  /** Custom mode: the leave type's `system_code` (built-in behaviour it maps to), or null. */
  systemCode?: string | null;
  /** Custom mode: display name of the tenant's leave type (used in messages). */
  leaveTypeName?: string;
  /** Custom mode: the leave type's own gender restriction (a tenant rule's wins when set). */
  typeGenderRestriction?: "male" | "female" | null;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  computedDays: number;   // actual days debited after holiday calculation
  holidaysInRange: string[];
  workingDaysInRange: number;
}

// ─── Leave Policy Master ────────────────────────────────────────────────────

/**
 * Platform DEFAULT leave policy catalog. DOM-009: this used to be the ONLY
 * source validateLeaveRequest consulted, so an HR admin's edits made through
 * policy-admin-routes.ts (persisted to hrms_leave_policy_rules) had no effect
 * on the apply path — a dead-end admin form. It now serves purely as the
 * fallback used when a tenant has not configured its own policy row for a
 * given (leaveTypeId, employeeType) combination, preserving prior behavior
 * for tenants who never customized anything.
 */
export const LEAVE_POLICIES: LeavePolicy[] = [
  { code: "CL",   name: "Casual Leave",       maxDaysPerYear: 8,   carryForward: false, maxAccumulation: 8,   encashable: false, countMethod: "calendar",     maxContinuousDays: 8,   minServiceYears: 0, applicableTo: ["permanent", "temporary", "contract", "deputation"], prefixSuffixRule: true,  sandwichRule: true },
  { code: "EL",   name: "Earned Leave",        maxDaysPerYear: 30,  carryForward: true,  maxAccumulation: 300, encashable: true,  countMethod: "working_days", maxContinuousDays: 180, minServiceYears: 1, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "HPL",  name: "Half Pay Leave",      maxDaysPerYear: 20,  carryForward: true,  maxAccumulation: 9999,encashable: false, countMethod: "calendar",     maxContinuousDays: 180, minServiceYears: 0, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "COML", name: "Commuted Leave",      maxDaysPerYear: 0,   carryForward: false, maxAccumulation: 0,   encashable: false, countMethod: "calendar",     maxContinuousDays: 180, minServiceYears: 0, applicableTo: ["permanent"],                                        prefixSuffixRule: false, sandwichRule: false },
  { code: "ML",   name: "Maternity Leave",     maxDaysPerYear: 180, carryForward: false, maxAccumulation: 180, encashable: false, countMethod: "calendar",     maxContinuousDays: 180, minServiceYears: 0, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "PL",   name: "Paternity Leave",     maxDaysPerYear: 15,  carryForward: false, maxAccumulation: 15,  encashable: false, countMethod: "calendar",     maxContinuousDays: 15,  minServiceYears: 0, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "CCL",  name: "Child Care Leave",    maxDaysPerYear: 365, carryForward: false, maxAccumulation: 730, encashable: false, countMethod: "calendar",     maxContinuousDays: 365, minServiceYears: 0, applicableTo: ["permanent"],                                        prefixSuffixRule: false, sandwichRule: false },
  { code: "SL",   name: "Study Leave",         maxDaysPerYear: 365, carryForward: false, maxAccumulation: 730, encashable: false, countMethod: "calendar",     maxContinuousDays: 730, minServiceYears: 5, applicableTo: ["permanent"],                                        prefixSuffixRule: false, sandwichRule: false },
  { code: "SCL",  name: "Special Casual Leave",maxDaysPerYear: 10,  carryForward: false, maxAccumulation: 10,  encashable: false, countMethod: "calendar",     maxContinuousDays: 10,  minServiceYears: 0, applicableTo: ["permanent", "deputation"],                          prefixSuffixRule: false, sandwichRule: false },
  { code: "CO",   name: "Compensatory Off",    maxDaysPerYear: 0,   carryForward: false, maxAccumulation: 0,   encashable: false, countMethod: "calendar",     maxContinuousDays: 3,   minServiceYears: 0, applicableTo: ["permanent", "temporary", "contract", "deputation"], prefixSuffixRule: false, sandwichRule: false },
];

// ─── Tenant-configured policy resolution (DOM-009) ─────────────────────────

/**
 * Translate a tenant's admin-configured hrms_leave_policy_rules row into the
 * engine's LeavePolicy shape, layering it over the matching default catalog
 * entry (for `code`/`name`, which the DB row doesn't carry). `applicableTo`
 * is narrowed to just this employeeType — the row's existence for exactly
 * this (leaveTypeId, employeeType) pair already proves eligibility, so R1
 * below trivially passes for a tenant-configured combination instead of
 * being gated by the default catalog's narrower bucket list.
 */
function tenantPolicyToEngine(row: LeavePolicyRuleRow, fallback: LeavePolicy, employeeType: EmployeeType): LeavePolicy {
  return {
    ...fallback,
    maxDaysPerYear: row.maxDaysPerYear,
    carryForward: row.carryForward,
    maxAccumulation: row.maxAccumulation,
    encashable: row.encashable,
    countMethod: row.countMethod === "working_days" ? "working_days" : "calendar",
    maxContinuousDays: row.maxContinuousDays,
    minServiceYears: Math.ceil(row.minServiceMonths / 12),
    applicableTo: [employeeType],
    prefixSuffixRule: row.prefixSuffixRule,
    sandwichRule: row.sandwichRule,
  };
}

export interface AccumulationCap {
  carryForward: boolean;
  maxAccumulation: number;
}

/**
 * DOM-009 — the effective carry-forward + max-accumulation cap for a leave
 * type: the tenant's admin-configured policy row wins when one exists;
 * otherwise the platform default catalog entry for the code (e.g. EL's
 * hardcoded 300-day cap) preserves prior behavior for tenants who never
 * customized anything; a code unknown to both (a fully custom leave type
 * with no policy configured) has no cap enforced — matching the existing
 * "nothing breaks" fallback this module already uses for engine-unknown
 * codes elsewhere (see routes.ts's enforceCcsLeaveRules).
 */
export function resolveAccumulationCap(policyRow: LeavePolicyRuleRow | null, leaveCode: string): AccumulationCap {
  if (policyRow) return { carryForward: policyRow.carryForward, maxAccumulation: policyRow.maxAccumulation };
  const def = LEAVE_POLICIES.find((p) => p.code === leaveCode);
  if (def) return { carryForward: def.carryForward, maxAccumulation: def.maxAccumulation };
  return { carryForward: false, maxAccumulation: 0 };
}

// ─── Holiday-aware date calculations ────────────────────────────────────────

export async function getHolidaysInRange(tenantId: string, from: string, to: string): Promise<string[]> {
  const rows = await scopedRead((tx) => tx.select({ date: hrmsHolidays.date }).from(hrmsHolidays)
    .where(and(eq(hrmsHolidays.tenantId, tenantId), gte(hrmsHolidays.date, from), lte(hrmsHolidays.date, to))));
  return rows.map(r => String(r.date));
}

/**
 * Tx-scoped variant of getHolidaysInRange: reads through the caller's
 * already-open transaction instead of opening a nested one via scopedRead.
 * scopedRead calls db.transaction() internally (see shared/db.ts) —
 * invoking it from inside an ALREADY-OPEN db.transaction(), as
 * attendance/leave-sync.ts's markLeaveDaysOnAttendance always is (called
 * from within leave/consumer.ts's leaveApprove transaction), opens a SECOND
 * transaction competing for a connection from the same pool as the outer
 * one, deadlocking every in-flight command once concurrency reaches
 * pool.max — see employee/repo.ts's findByIdTx, which documents and fixes
 * the identical hazard for employee reads.
 */
export async function getHolidaysInRangeTx(
  tx: Pick<typeof db, "select">, tenantId: string, from: string, to: string,
): Promise<string[]> {
  const rows = await (tx as typeof db).select({ date: hrmsHolidays.date }).from(hrmsHolidays)
    .where(and(eq(hrmsHolidays.tenantId, tenantId), gte(hrmsHolidays.date, from), lte(hrmsHolidays.date, to)));
  return rows.map(r => String(r.date));
}

/**
 * Whole completed years of service between two YYYY-MM-DD dates (UTC),
 * month/day aware. A plain (yearB - yearA) subtraction over-counts by up to
 * a full year at a calendar boundary — e.g. an employee who joined
 * 2026-03-01 would read as "1 year" on 2027-01-01 and be wrongly cleared
 * through minimum-service gates (such as EL's 1-year rule) despite having
 * served only ~10 months. Anchoring to the actual elapsed term fixes that.
 */
function completedYearsBetween(startStr: string, asOfStr: string): number {
  // Tolerate an ISO timestamp as well as a bare YYYY-MM-DD date.
  const start = new Date(`${String(startStr).slice(0, 10)}T00:00:00Z`);
  const asOf = new Date(`${String(asOfStr).slice(0, 10)}T00:00:00Z`);
  if (isNaN(start.getTime()) || isNaN(asOf.getTime())) return 0;
  let years = asOf.getUTCFullYear() - start.getUTCFullYear();
  const monthDelta = asOf.getUTCMonth() - start.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && asOf.getUTCDate() < start.getUTCDate())) years--;
  return years < 0 ? 0 : years;
}

// Exported (bug fix): attendance/leave-sync.ts and internal/routes.ts's
// payroll LOP calc used to have their own second, hardcoded, expiring
// holiday calendar (leave/holidays.ts) instead of using this module's real,
// tenant-configurable hrms_holidays — see getHolidaysInRange below, which
// they now call directly. Exporting isWeekend lets them apply the exact same
// weekend rule this module already uses, with no second implementation.
export function isWeekend(dateStr: string): boolean {
  const d = new Date(`${dateStr}T00:00:00Z`);
  return d.getUTCDay() === 0 || d.getUTCDay() === 6;
}

function dateRange(from: string, to: string): string[] {
  const dates: string[] = [];
  const cur = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cur <= end) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

export function countWorkingDaysExcludingHolidays(from: string, to: string, holidays: Set<string>): number {
  const dates = dateRange(from, to);
  return dates.filter(d => !isWeekend(d) && !holidays.has(d)).length;
}

export function countCalendarDays(from: string, to: string): number {
  return dateRange(from, to).length;
}

// ─── Prefix/Suffix & Sandwich Rules ────────────────────────────────────────

function getPrefixSuffixHolidays(from: string, to: string, holidays: Set<string>): string[] {
  const extra: string[] = [];
  // Check day before from
  const before = new Date(`${from}T00:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  const beforeStr = before.toISOString().slice(0, 10);
  if (isWeekend(beforeStr) || holidays.has(beforeStr)) extra.push(beforeStr);
  // Check day after to
  const after = new Date(`${to}T00:00:00Z`);
  after.setUTCDate(after.getUTCDate() + 1);
  const afterStr = after.toISOString().slice(0, 10);
  if (isWeekend(afterStr) || holidays.has(afterStr)) extra.push(afterStr);
  return extra;
}

function getSandwichedHolidays(from: string, to: string, holidays: Set<string>): string[] {
  const dates = dateRange(from, to);
  return dates.filter(d => isWeekend(d) || holidays.has(d));
}

// ─── Main Validation ────────────────────────────────────────────────────────

export async function validateLeaveRequest(input: LeaveValidationInput): Promise<ValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Find the default (platform catalog) policy — also serves as the guard
  // against a leave code the engine doesn't know about at all.
  // S8-G3: `custom` is true only for a tenant that opted in. `sysCode` is the built-in behaviour the
  // checks below key on: the leave code itself on the legacy path (identical to before), the type's
  // `system_code` (possibly null) on the row-based path.
  const custom = input.customRules === true;
  const sysCode: string | null = custom ? (input.systemCode ?? null) : input.leaveCode;
  const defaultPolicy = LEAVE_POLICIES.find(p => p.code === sysCode);
  if (!defaultPolicy && !custom) {
    return { valid: false, errors: [`Unknown leave code: ${input.leaveCode}`], warnings: [], computedDays: 0, holidaysInRange: [], workingDaysInRange: 0 };
  }

  // DOM-009: prefer the tenant's admin-configured policy for this leave type
  // + employee type; fall back to the platform default catalog above for
  // tenants who never customized this combination.
  let tenantRow: LeavePolicyRuleRow | null = null;
  if (input.leaveTypeId) {
    if (custom) {
      // S8-G3: `contract` / `contractual` are the same employee type.
      for (const cand of leaveEmployeeTypeCandidates(input.rawEmployeeType ?? input.employeeType)) {
        tenantRow = await findTenantLeavePolicy(input.tenantId, input.leaveTypeId, cand);
        if (tenantRow) break;
      }
    } else {
      tenantRow = await findTenantLeavePolicy(input.tenantId, input.leaveTypeId, input.rawEmployeeType ?? input.employeeType);
    }
  }
  if (custom && !defaultPolicy && !tenantRow) {
    const label = input.leaveTypeName ?? input.leaveCode;
    return { valid: false, errors: [`NO_LEAVE_RULE: no leave rule is defined for ${label} (${input.leaveCode}) for ${input.rawEmployeeType ?? input.employeeType} employees`], warnings: [], computedDays: 0, holidaysInRange: [], workingDaysInRange: 0 };
  }
  // Custom mode with no built-in behind the type: a neutral base the tenant row overrides entirely.
  const baseline: LeavePolicy = defaultPolicy ?? {
    code: input.leaveCode as LeaveCategory, name: input.leaveTypeName ?? input.leaveCode,
    maxDaysPerYear: 0, carryForward: false, maxAccumulation: 0, encashable: false, countMethod: "calendar",
    maxContinuousDays: 365, minServiceYears: 0, applicableTo: [input.employeeType], prefixSuffixRule: false, sandwichRule: false,
  };
  const policy: LeavePolicy = tenantRow
    ? tenantPolicyToEngine(tenantRow, custom && input.leaveTypeName ? { ...baseline, name: input.leaveTypeName, code: input.leaveCode as LeaveCategory } : baseline, input.employeeType)
    : baseline;

  // R1: Eligibility by employee type
  if (!policy.applicableTo.includes(input.employeeType)) {
    errors.push(`${policy.name} (${policy.code}) is not available for ${input.employeeType} employees`);
  }

  // R2: Probation check
  if (custom) {
    // S8-G3: probation is a rule property. A tenant rule says so itself; with no tenant rule only the
    // built-in Casual Leave is allowed (the legacy behaviour).
    const allowedInProbation = tenantRow ? tenantRow.allowedInProbation === true : sysCode === "CL";
    if (input.isOnProbation && !allowedInProbation) {
      errors.push(`${policy.name} cannot be availed during probation`);
    }
  } else if (input.isOnProbation && input.leaveCode !== "CL") {
    errors.push(`Only Casual Leave (CL) is allowed during probation. ${policy.name} cannot be availed`);
  }

  // R3: Minimum service requirement — completed years of service evaluated as
  // of the leave start date (fromDate), not a wall-clock calendar-year diff.
  const serviceYears = completedYearsBetween(input.serviceStartDate, input.fromDate);
  if (serviceYears < policy.minServiceYears) {
    errors.push(`${policy.name} requires minimum ${policy.minServiceYears} year(s) of service. Current: ${serviceYears} years`);
  }

  // R4: CCL gender + children check
  if (sysCode === "CCL") {
    if (input.gender !== "female") errors.push("Child Care Leave is available only for women employees");
    if ((input.childrenCount ?? 0) >= 2) errors.push("CCL not available for employees with 2 or more surviving children");
  }

  // R5: Paternity/Maternity gender check
  if (sysCode === "ML" && input.gender === "male") errors.push("Maternity Leave is for women employees only");
  if (sysCode === "PL" && input.gender === "female") errors.push("Paternity Leave is for male employees only");
  if (custom && sysCode !== "ML" && sysCode !== "PL" && sysCode !== "CCL") {
    // S8-G3: a tenant-defined gender restriction (the rule row's wins over the type's).
    const restricted = tenantRow?.genderRestriction ?? input.typeGenderRestriction ?? null;
    if ((restricted === "male" || restricted === "female") && input.gender && input.gender !== "other" && input.gender !== restricted) {
      errors.push(`${policy.name} is available to ${restricted === "female" ? "women" : "men"} only`);
    }
  }

  // Get holidays from DB for accurate calculation
  const holidaysInRange = await getHolidaysInRange(input.tenantId, input.fromDate, input.toDate);
  const holidaySet = new Set(holidaysInRange);

  // Compute actual days based on count method
  let computedDays: number;
  let workingDaysInRange: number;

  const halfDay = input.dayPart != null && input.dayPart !== "full";
  if (halfDay) {
    // Half-day / short leave: one working day, charged 0.5. A weekend or a
    // holiday has nothing to take half of, so it is rejected (never silently
    // converted); sandwich / prefix-suffix rules cannot apply to a single day.
    if (sysCode !== "CL") errors.push("Half-day and short leave can only be taken as Casual Leave (CL)");
    if (input.fromDate !== input.toDate) errors.push("A half-day or short leave must be a single date");
    workingDaysInRange = countWorkingDaysExcludingHolidays(input.fromDate, input.fromDate, holidaySet);
    if (workingDaysInRange === 0) errors.push(`${input.fromDate} is a weekend or holiday; a half-day or short leave must fall on a working day`);
    computedDays = dayPartUnits(input.dayPart as LeaveDayPart);
  } else if (policy.countMethod === "working_days") {
    workingDaysInRange = countWorkingDaysExcludingHolidays(input.fromDate, input.toDate, holidaySet);
    computedDays = workingDaysInRange;
  } else {
    workingDaysInRange = countWorkingDaysExcludingHolidays(input.fromDate, input.toDate, holidaySet);
    computedDays = countCalendarDays(input.fromDate, input.toDate);
  }

  // R6: Sandwich rule (CL only)
  if (policy.sandwichRule && computedDays > 1) {
    const sandwiched = getSandwichedHolidays(input.fromDate, input.toDate, holidaySet);
    if (sandwiched.length > 0) {
      computedDays = countCalendarDays(input.fromDate, input.toDate); // all days count
      warnings.push(`Sandwich rule applied: ${sandwiched.length} holiday(s) between leave dates counted as leave`);
    }
  }

  // R7: Prefix/suffix rule (CL only, not for 1-day leave)
  if (policy.prefixSuffixRule && computedDays > 1) {
    const prefSuf = getPrefixSuffixHolidays(input.fromDate, input.toDate, holidaySet);
    if (prefSuf.length > 0) {
      computedDays += prefSuf.length;
      warnings.push(`Prefix/suffix rule: ${prefSuf.length} adjacent holiday(s) added to leave count`);
    }
  }

  // R8: Balance check
  if (computedDays > input.currentBalance) {
    errors.push(`Insufficient balance: requested ${computedDays} days (computed) but only ${input.currentBalance} days available`);
  }

  // R9: Max continuous days — the calendar span (absence from office) must not
  // exceed the policy's maxContinuousDays, regardless of how many are "counted"
  // as leave (working days vs calendar method). CCS defines "continuous" as the
  // full absence period including weekends/holidays in between.
  const calendarSpan = countCalendarDays(input.fromDate, input.toDate);
  if (calendarSpan > policy.maxContinuousDays) {
    errors.push(`Exceeds maximum continuous ${policy.name}: ${calendarSpan} calendar days absent > allowed ${policy.maxContinuousDays} days`);
  }

  // R10: Max accumulation warning — informational here (this function only
  // validates a leave application; it never touches the allocation balance).
  // DOM-009: the ACTUAL enforcement — capping totalDays/balanceDays and
  // lapsing the excess — happens where the balance is actually credited
  // (the leaveAllocate consumer, via resolveAccumulationCap above), not here.
  if (policy.carryForward && input.totalAccumulated > policy.maxAccumulation) {
    warnings.push(`Total accumulated ${policy.code} (${input.totalAccumulated}) exceeds max ${policy.maxAccumulation}. Excess will lapse`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    computedDays,
    holidaysInRange,
    workingDaysInRange,
  };
}
