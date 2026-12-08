import type { CriterionRow } from "./schema.js";

export interface BeneficiaryProfile {
  age?: number;
  incomeAnnualMinor?: bigint;
  category?: string;
  geography?: string;
}

export function checkEligibility(criteria: CriterionRow[], profile: BeneficiaryProfile): { eligible: boolean; reason?: string } {
  for (const c of criteria) {
    if (c.criterionKey === "age") {
      const age = profile.age;
      if (age === undefined || age === null) return { eligible: false, reason: "age not provided" };
      if (c.minValue && age < Number(c.minValue)) return { eligible: false, reason: `age ${age} below minimum ${c.minValue}` };
      if (c.maxValue && age > Number(c.maxValue)) return { eligible: false, reason: `age ${age} exceeds maximum ${c.maxValue}` };
    }
    if (c.criterionKey === "income") {
      const income = profile.incomeAnnualMinor ?? 0n;
      if (c.maxValue && income > BigInt(c.maxValue)) return { eligible: false, reason: `income ${income} exceeds limit ${c.maxValue}` };
    }
    if (c.criterionKey === "category") {
      if (c.allowedValues && c.allowedValues.length > 0) {
        if (!profile.category || !c.allowedValues.includes(profile.category)) {
          return { eligible: false, reason: `category '${profile.category}' not in allowed list` };
        }
      }
    }
    if (c.criterionKey === "geography") {
      if (c.allowedValues && c.allowedValues.length > 0) {
        if (!profile.geography || !c.allowedValues.includes(profile.geography)) {
          return { eligible: false, reason: `geography '${profile.geography}' not in allowed list` };
        }
      }
    }
  }
  return { eligible: true };
}

/** The scheme fields the submit / approve gates read (DEF-27). */
export interface SchemeGate {
  status: string;
  openAt: Date | null;
  closeAt: Date | null;
  minAmountMinor: bigint;
  maxAmountMinor: bigint;
}

export type GateViolation = { code: string; message: string };

/**
 * DEF-27: a scheme takes applications only while it is `active` and `at` lies inside its open/close window (an unset
 * bound is open-ended). Pure; the caller supplies the instant so submit (now) and approve (the submission instant) share it.
 */
export function schemeWindowViolation(scheme: SchemeGate, at: Date): GateViolation | null {
  if (scheme.status !== "active") {
    return { code: "SCHEME_NOT_OPEN", message: `scheme is ${scheme.status}, not active` };
  }
  if (scheme.openAt && at.getTime() < scheme.openAt.getTime()) {
    return { code: "SCHEME_WINDOW_NOT_OPEN", message: `scheme opens on ${scheme.openAt.toISOString()}` };
  }
  if (scheme.closeAt && at.getTime() > scheme.closeAt.getTime()) {
    return { code: "SCHEME_WINDOW_CLOSED", message: `scheme closed on ${scheme.closeAt.toISOString()}` };
  }
  return null;
}

/**
 * DEF-27: the approved amount is positive, never above what the applicant requested, and inside the scheme's per-grant
 * limits (min applies when > 0; a max of 0 means the scheme sets no ceiling). Pure; all amounts are paise bigint.
 */
export function approvedAmountViolation(
  requested: bigint,
  approved: bigint,
  scheme: Pick<SchemeGate, "minAmountMinor" | "maxAmountMinor">,
): GateViolation | null {
  if (approved <= 0n) return { code: "APPROVED_AMOUNT_INVALID", message: "approved amount must be positive" };
  if (approved > requested) {
    return { code: "APPROVED_EXCEEDS_REQUESTED", message: `approved amount ${approved} exceeds the requested amount ${requested}` };
  }
  if (scheme.minAmountMinor > 0n && approved < scheme.minAmountMinor) {
    return { code: "APPROVED_BELOW_SCHEME_MIN", message: `approved amount ${approved} is below the scheme minimum ${scheme.minAmountMinor}` };
  }
  if (scheme.maxAmountMinor > 0n && approved > scheme.maxAmountMinor) {
    return { code: "APPROVED_ABOVE_SCHEME_MAX", message: `approved amount ${approved} exceeds the scheme maximum ${scheme.maxAmountMinor}` };
  }
  return null;
}
