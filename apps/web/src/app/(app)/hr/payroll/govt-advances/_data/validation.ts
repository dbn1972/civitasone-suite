/**
 * Client-side mirrors of payroll-service advances/validators.ts (so a bad form
 * never round-trips to a 400). The service stays the authority.
 * Money is parsed from the typed rupees string to integer paise with no float math.
 */
import { z } from "zod";
import { minorToSafeNumber, nonNegativeRupeesToMinorString, percentToBps, rupeesToMinorString } from "@/lib/money";
import type { Advance, AdvanceType } from "./types";

export const MAX_MONEY_MINOR = 10_000_000_000; // Rs 10 crore in paise
export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export type FieldErrors = Record<string, string>;

/** Positive rupees text -> integer paise, or null when empty / invalid / above the platform ceiling. */
export function rupeesToPaise(input: string): number | null {
  const n = minorToSafeNumber(rupeesToMinorString(input));
  return n !== null && n <= MAX_MONEY_MINOR ? n : null;
}

/** Zero-or-more rupees text -> integer paise. */
export function rupeesToPaiseAllowZero(input: string): number | null {
  const n = minorToSafeNumber(nonNegativeRupeesToMinorString(input));
  return n !== null && n <= MAX_MONEY_MINOR ? n : null;
}

/** Whole-number text -> integer, or null. */
export function wholeNumber(input: string): number | null {
  const t = input.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

export function zodErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

// ─── apply ───────────────────────────────────────────────────────────────────

export interface ApplyAdvanceInput {
  employeeId: string;
  typeCode: string;
  requestedMinor: number | null;
  principalInstalments: number | null;
  purpose: string;
}

export function applyAdvanceSchema(type: AdvanceType | undefined) {
  const maxInstalments = Math.min(360, type?.maxPrincipalInstalments ?? 360);
  const maxMinor = Math.min(MAX_MONEY_MINOR, type?.maxPrincipalMinor ?? MAX_MONEY_MINOR);
  return z.object({
    employeeId: z.string().uuid("Choose the employee this advance is for."),
    typeCode: z.string().trim().min(1, "Choose an advance type.").max(32),
    requestedMinor: z
      .number({ invalid_type_error: "Enter the amount in rupees, for example 25000 or 25000.50." })
      .int()
      .positive("Enter an amount above zero.")
      .max(maxMinor, type?.maxPrincipalMinor ? "That is above the limit for this advance type." : "That amount is too large."),
    principalInstalments: z
      .number({ invalid_type_error: "Enter the number of monthly instalments." })
      .int("Enter a whole number of instalments.")
      .min(1, "Enter at least 1 instalment.")
      .max(maxInstalments, `This advance type allows at most ${maxInstalments} instalments.`),
    purpose: z.string().trim().max(500, "Keep the purpose under 500 characters."),
  });
}

// ─── sanction ────────────────────────────────────────────────────────────────

export interface SanctionInput {
  sanctionedRupees: string;
  principalInstalments: string;
  interestInstalments: string;
  remarks: string;
}

export function validateSanction(input: SanctionInput, advance: Advance): { ok: true; body: Record<string, unknown> } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const body: Record<string, unknown> = {};
  if (input.sanctionedRupees.trim()) {
    const minor = rupeesToPaise(input.sanctionedRupees);
    if (minor === null) errors.sanctionedMinor = "Enter the sanctioned amount in rupees, for example 25000.";
    else if (minor > advance.requestedMinor) errors.sanctionedMinor = "The sanctioned amount can't be more than the amount requested.";
    else body.sanctionedMinor = minor;
  }
  if (input.principalInstalments.trim()) {
    const n = wholeNumber(input.principalInstalments);
    if (n === null || n < 1 || n > 360) errors.principalInstalments = "Enter a whole number from 1 to 360.";
    else body.principalInstalments = n;
  }
  const interestBearing = advance.interestRateBps > 0;
  if (input.interestInstalments.trim()) {
    const n = wholeNumber(input.interestInstalments);
    if (n === null || n < 1 || n > 120) errors.interestInstalments = "Enter a whole number from 1 to 120.";
    else body.interestInstalments = n;
  } else if (interestBearing && advance.interestInstalments === null) {
    errors.interestInstalments = "This advance bears interest, so enter at least one interest instalment.";
  }
  const remarks = input.remarks.trim();
  if (remarks.length < 1) errors.remarks = "Add a remark for the sanction record.";
  else if (remarks.length > 500) errors.remarks = "Keep the remark under 500 characters.";
  else body.remarks = remarks;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, body };
}

// ─── disburse / foreclose ────────────────────────────────────────────────────

export function validateDisburse(input: { recoveryStartPeriod: string; reason: string }): { ok: true; body: Record<string, unknown> } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const body: Record<string, unknown> = {};
  const period = input.recoveryStartPeriod.trim();
  if (period) {
    if (!PERIOD_RE.test(period)) errors.recoveryStartPeriod = "Choose a month, for example 2027-02.";
    else body.recoveryStartPeriod = period;
  }
  const reason = input.reason.trim();
  if (reason.length > 500) errors.reason = "Keep the note under 500 characters.";
  else if (reason) body.reason = reason;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, body };
}

export type ForecloseMode = "lump_sum" | "payroll";

export function validateForeclose(input: { mode: ForecloseMode; receiptRef: string; period: string; reason: string }): { ok: true; body: Record<string, unknown> } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const body: Record<string, unknown> = { mode: input.mode };
  if (input.mode === "lump_sum") {
    const ref = input.receiptRef.trim();
    if (!ref) errors.receiptRef = "Enter the receipt number for the lump-sum payment.";
    else if (ref.length > 128) errors.receiptRef = "Keep the receipt number under 128 characters.";
    else body.receiptRef = ref;
  }
  const period = input.period.trim();
  if (period) {
    if (!PERIOD_RE.test(period)) errors.period = "Choose a month, for example 2027-02.";
    else body.period = period;
  }
  const reason = input.reason.trim();
  if (reason.length < 3) errors.reason = "Give a reason of at least 3 characters.";
  else if (reason.length > 500) errors.reason = "Keep the reason under 500 characters.";
  else body.reason = reason;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, body };
}

// ─── advance-type admin ──────────────────────────────────────────────────────

export interface AdvanceTypeFormInput {
  name: string;
  interestPercent: string;
  maxPrincipalRupees: string;
  maxBasicMultiple: string;
  maxPrincipalInstalments: string;
  maxInterestInstalments: string;
  oneActivePerType: boolean;
  active: boolean;
  changeReason: string;
}

export function validateAdvanceType(input: AdvanceTypeFormInput): { ok: true; body: Record<string, unknown> } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const name = input.name.trim();
  if (!name) errors.name = "Enter a name for this advance type.";
  else if (name.length > 100) errors.name = "Keep the name under 100 characters.";

  const bps = percentToBps(input.interestPercent);
  if (bps === null || bps > 10_000) errors.interestRateBps = "Enter the yearly interest rate from 0 to 100, with up to 2 decimals.";

  let maxPrincipalMinor: number | null = null;
  if (input.maxPrincipalRupees.trim()) {
    maxPrincipalMinor = rupeesToPaise(input.maxPrincipalRupees);
    if (maxPrincipalMinor === null) errors.maxPrincipalMinor = "Enter the limit in rupees, or leave it blank for no fixed limit.";
  }
  let maxBasicMultiple: number | null = null;
  if (input.maxBasicMultiple.trim()) {
    maxBasicMultiple = wholeNumber(input.maxBasicMultiple);
    if (maxBasicMultiple === null || maxBasicMultiple < 1 || maxBasicMultiple > 1200) errors.maxBasicMultiple = "Enter a whole number of months of basic pay (1 to 1200), or leave it blank.";
  }
  const maxPrincipalInstalments = wholeNumber(input.maxPrincipalInstalments);
  if (maxPrincipalInstalments === null || maxPrincipalInstalments < 1 || maxPrincipalInstalments > 360) errors.maxPrincipalInstalments = "Enter a whole number from 1 to 360.";
  const maxInterestInstalments = wholeNumber(input.maxInterestInstalments);
  if (maxInterestInstalments === null || maxInterestInstalments > 120) errors.maxInterestInstalments = "Enter a whole number from 0 to 120.";
  else if (bps !== null && bps > 0 && maxInterestInstalments < 1) errors.maxInterestInstalments = "An interest-bearing type needs at least one interest instalment.";
  else if (bps === 0 && maxInterestInstalments > 0) errors.maxInterestInstalments = "An interest-free type can't have interest instalments. Enter 0.";

  const reason = input.changeReason.trim();
  if (reason.length < 10) errors.changeReason = "Explain the change in at least 10 characters. It is kept in the audit trail.";
  else if (reason.length > 500) errors.changeReason = "Keep the reason under 500 characters.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    body: {
      name,
      interestRateBps: bps,
      maxPrincipalMinor,
      maxBasicMultiple,
      maxPrincipalInstalments,
      maxInterestInstalments,
      oneActivePerType: input.oneActivePerType,
      active: input.active,
      changeReason: reason,
    },
  };
}
