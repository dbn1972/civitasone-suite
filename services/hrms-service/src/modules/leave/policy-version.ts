/**
 * Effective-dated leave policy versions -- the PURE half (no DB, no I/O).
 *
 * A leave policy is a slowly-changing dimension keyed by (tenant, leave type code, effective_from). The
 * policy that applies to a leave application / credit / encashment is the APPROVED version with the
 * greatest effective_from on or before the AS-OF date (the application's own period, the credit date, the
 * retirement date), never "whatever is current now". Changing a policy therefore never rewrites how an
 * earlier date was (or would be) treated.
 *
 * The built-in BASELINE reproduces, value for value, what used to be hard-coded in rules-engine.ts
 * (LEAVE_POLICIES) and year-end.ts (EL 15 + 2.5/month, HPL 10 + 5/3, CL 8). It is the initial version
 * (effective 2000-01-01) for any tenant without rows, and the seed migration 0275 writes the same values,
 * so existing leave logic is byte-for-byte unchanged until an admin approves a 'configured' version.
 */

export type AccrualFrequency = "none" | "monthly" | "half_yearly" | "yearly";
export type EncashmentRule = "none" | "on_retirement" | "in_service" | "any";
export type PolicySource = "system_default" | "configured";
export type PolicyStatus = "pending" | "approved" | "rejected";

export const BASELINE_EFFECTIVE_FROM = "2000-01-01";

export interface LeavePolicyVersion {
  /** null for the in-code baseline (no DB row). */
  id: string | null;
  leaveTypeCode: string;
  effectiveFrom: string;
  status: PolicyStatus;
  source: PolicySource;
  accrualFrequency: AccrualFrequency;
  /** Days credited per accrual period (EL: 15 per half-year). */
  accrualPerPeriod: number;
  /** Pro-rata days per completed calendar month in the joining / exit period (EL: 2.5). */
  accrualPerCompletedMonth: number;
  maxDaysPerYear: number;
  /** Ceiling on the balance that may be held (EL: 300). */
  maxAccumulation: number;
  carryForward: boolean;
  /** Most days that may be carried into the next leave year; null = only maxAccumulation limits it. */
  carryForwardCap: number | null;
  encashmentRule: EncashmentRule;
  encashmentMaxDays: number;
  minServiceMonths: number;
  countMethod: "calendar" | "working_days";
  maxContinuousDays: number;
  sandwichRule: boolean;
  prefixSuffixRule: boolean;
  /** HPL days debited per day of commuted leave (CCS: 2). null where not relevant. */
  halfPayConversionRatio: number | null;
}

/** The structural slice of rules-engine's LeavePolicy this file needs (avoids importing the engine). */
export interface CatalogueEntry {
  code: string;
  maxDaysPerYear: number; carryForward: boolean; maxAccumulation: number; encashable: boolean;
  countMethod: "calendar" | "working_days"; maxContinuousDays: number; minServiceYears: number;
  prefixSuffixRule: boolean; sandwichRule: boolean;
}

interface AccrualShape { frequency: AccrualFrequency; perPeriod: number; perMonth: number }
const BASELINE_ACCRUAL: Readonly<Record<string, AccrualShape>> = {
  EL: { frequency: "half_yearly", perPeriod: 15, perMonth: 2.5 },
  HPL: { frequency: "half_yearly", perPeriod: 10, perMonth: 5 / 3 },
  CL: { frequency: "yearly", perPeriod: 8, perMonth: 0 },
};
const BASELINE_HALF_PAY_RATIO: Readonly<Record<string, number>> = { HPL: 2, COML: 2 };
export const BASELINE_EL_ENCASHMENT_MAX_DAYS = 300;

/** The built-in initial version of a leave code, derived from the engine catalogue entry (or a neutral one). */
export function baselineVersion(code: string, cat: CatalogueEntry | undefined): LeavePolicyVersion {
  const acc = BASELINE_ACCRUAL[code];
  return {
    id: null, leaveTypeCode: code, effectiveFrom: BASELINE_EFFECTIVE_FROM, status: "approved", source: "system_default",
    accrualFrequency: acc?.frequency ?? "none",
    accrualPerPeriod: acc?.perPeriod ?? 0,
    accrualPerCompletedMonth: acc?.perMonth ?? 0,
    maxDaysPerYear: cat?.maxDaysPerYear ?? 0,
    maxAccumulation: cat?.maxAccumulation ?? 0,
    carryForward: cat?.carryForward ?? false,
    carryForwardCap: null,
    encashmentRule: cat?.encashable ? "any" : "none",
    encashmentMaxDays: cat?.encashable ? BASELINE_EL_ENCASHMENT_MAX_DAYS : 0,
    minServiceMonths: (cat?.minServiceYears ?? 0) * 12,
    countMethod: cat?.countMethod ?? "calendar",
    maxContinuousDays: cat?.maxContinuousDays ?? 365,
    sandwichRule: cat?.sandwichRule ?? false,
    prefixSuffixRule: cat?.prefixSuffixRule ?? false,
    halfPayConversionRatio: BASELINE_HALF_PAY_RATIO[code] ?? null,
  };
}

/**
 * The version in force on `asOf` (YYYY-MM-DD): the APPROVED one with the greatest effective_from <= asOf.
 * Pending and rejected versions never apply. Returns null when none qualifies (caller falls back to the baseline).
 */
export function pickEffectiveVersion(versions: readonly LeavePolicyVersion[], asOf: string): LeavePolicyVersion | null {
  const day = asOf.slice(0, 10);
  let best: LeavePolicyVersion | null = null;
  for (const v of versions) {
    if (v.status !== "approved" || v.effectiveFrom > day) continue;
    if (!best || v.effectiveFrom > best.effectiveFrom) best = v;
  }
  return best;
}

/** Whole calendar months completed between two dates (month/day aware, never negative). */
export function completedMonthsBetween(startStr: string, asOfStr: string): number {
  const s = new Date(`${String(startStr).slice(0, 10)}T00:00:00Z`);
  const e = new Date(`${String(asOfStr).slice(0, 10)}T00:00:00Z`);
  if (isNaN(s.getTime()) || isNaN(e.getTime())) return 0;
  let m = (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + (e.getUTCMonth() - s.getUTCMonth());
  if (e.getUTCDate() < s.getUTCDate()) m--;
  return m < 0 ? 0 : m;
}

/** What the year-end / credit job needs, as resolved on the credit date. Defaults equal the old constants. */
export interface AccrualConfig {
  el: { halfYearCredit: number; perCompletedMonth: number; maxAccumulation: number };
  hpl: { halfYearCredit: number; perCompletedMonth: number };
  clPerYear: number;
  /** True when an admin-approved 'configured' CL version sets the entitlement (it then wins over the leave type's own maxDays). */
  clConfigured: boolean;
}

export const BASELINE_ACCRUAL_CONFIG: AccrualConfig = {
  el: { halfYearCredit: 15, perCompletedMonth: 2.5, maxAccumulation: 300 },
  hpl: { halfYearCredit: 10, perCompletedMonth: 5 / 3 },
  clPerYear: 8,
  clConfigured: false,
};

/**
 * Build the accrual config from the versions resolved for EL / HPL / CL. A missing version keeps the baseline.
 * The EL carry ceiling is the carry-forward cap when one is set, otherwise the max accumulation.
 */
export function accrualConfigFrom(v: { EL?: LeavePolicyVersion | null; HPL?: LeavePolicyVersion | null; CL?: LeavePolicyVersion | null }): AccrualConfig {
  const base = BASELINE_ACCRUAL_CONFIG;
  const near = (x: number, y: number): boolean => Math.abs(x - y) < 1e-4;
  return {
    el: v.EL ? {
      halfYearCredit: v.EL.accrualPerPeriod,
      perCompletedMonth: v.EL.accrualPerCompletedMonth,
      maxAccumulation: v.EL.carryForwardCap ?? v.EL.maxAccumulation,
    } : base.el,
    hpl: v.HPL ? {
      halfYearCredit: v.HPL.accrualPerPeriod,
      perCompletedMonth: near(v.HPL.accrualPerCompletedMonth, 5 / 3) ? 5 / 3 : v.HPL.accrualPerCompletedMonth,
    } : base.hpl,
    clPerYear: v.CL ? (v.CL.accrualPerPeriod > 0 ? v.CL.accrualPerPeriod : v.CL.maxDaysPerYear) : base.clPerYear,
    clConfigured: v.CL?.source === "configured",
  };
}
