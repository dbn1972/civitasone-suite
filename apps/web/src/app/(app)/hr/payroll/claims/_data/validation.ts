/**
 * Client-side mirrors of payroll-service claims/validators.ts. The service stays the authority;
 * these keep an obviously wrong form from round-tripping. Money is typed as rupees and parsed
 * to integer paise without float math.
 */
import { z } from "zod";
import {
  MAX_MONEY_MINOR,
  PERIOD_RE,
  rupeesToPaise,
  rupeesToPaiseAllowZero,
  wholeNumber,
  type FieldErrors,
} from "../../govt-advances/_data/validation";
import type { ClaimType } from "./types";

export interface ClaimFormState {
  employeeId: string | null;
  claimType: ClaimType;
  ltc: { journeyType: "hometown" | "all_india"; journeyDate: string; travellers: string; actualFare: string; destination: string };
  medical: { patientRelation: "self" | "spouse" | "child" | "parent"; treatmentFrom: string; treatmentTo: string; hospital: string; billed: string };
  cea: { childRef: string; academicYear: string; tuitionFees: string; hostelExpense: string };
  tada: { tourFrom: string; tourTo: string; purpose: string; nights: string; fare: string; lodging: string; dailyAllowance: string };
}

export function emptyClaimForm(employeeId: string | null = null): ClaimFormState {
  return {
    employeeId,
    claimType: "ltc",
    ltc: { journeyType: "hometown", journeyDate: "", travellers: "1", actualFare: "", destination: "" },
    medical: { patientRelation: "self", treatmentFrom: "", treatmentTo: "", hospital: "", billed: "" },
    cea: { childRef: "", academicYear: "", tuitionFees: "", hostelExpense: "" },
    tada: { tourFrom: "", tourTo: "", purpose: "", nights: "0", fare: "", lodging: "", dailyAllowance: "" },
  };
}

const NAN = Number.NaN;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");
const moneyMsg = "Enter the amount in rupees, for example 4500 or 4500.50.";
const money = z.number({ invalid_type_error: moneyMsg }).int().positive("Enter an amount above zero.").max(MAX_MONEY_MINOR, "That amount is too large.");
const money0 = z.number({ invalid_type_error: moneyMsg }).int().min(0).max(MAX_MONEY_MINOR, "That amount is too large.");

const ltcSchema = z.object({
  journeyType: z.enum(["hometown", "all_india"]),
  journeyDate: date,
  travellers: z.number({ invalid_type_error: "Enter how many people travelled." }).int().min(1, "At least 1 traveller.").max(10, "At most 10 travellers on one claim."),
  actualFareMinor: money,
  destination: z.string().trim().max(120, "Keep the destination under 120 characters.").optional(),
});
const medicalSchema = z
  .object({
    patientRelation: z.enum(["self", "spouse", "child", "parent"]),
    treatmentFrom: date,
    treatmentTo: date,
    hospital: z.string().trim().min(1, "Enter the hospital or clinic.").max(160, "Keep the name under 160 characters."),
    billedMinor: money,
  })
  .refine((d) => !d.treatmentFrom || !d.treatmentTo || d.treatmentTo >= d.treatmentFrom, { message: "Treatment can't end before it starts.", path: ["treatmentTo"] });
const ceaSchema = z
  .object({
    childRef: z.string().trim().min(1, "Enter the child's name.").max(80, "Keep the name under 80 characters."),
    academicYear: z
      .string()
      .regex(/^\d{4}-\d{2}$/, "Use the form 2025-26.")
      .refine((y) => (Number(y.slice(0, 4)) + 1) % 100 === Number(y.slice(5)), { message: "Academic year must be two consecutive years, for example 2025-26." }),
    tuitionFeesMinor: money0,
    hostelExpenseMinor: money0,
  })
  .refine((d) => d.tuitionFeesMinor + d.hostelExpenseMinor > 0, { message: "Claim at least one of tuition fees or hostel expense.", path: ["tuitionFeesMinor"] });
const tadaSchema = z
  .object({
    tourFrom: date,
    tourTo: date,
    purpose: z.string().trim().min(1, "Enter the purpose of the tour.").max(300, "Keep the purpose under 300 characters."),
    nights: z.number({ invalid_type_error: "Enter the number of nights." }).int().min(0).max(120, "At most 120 nights."),
    fareMinor: money0,
    lodgingMinor: money0,
    dailyAllowanceClaimedMinor: money0,
  })
  .refine((d) => !d.tourFrom || !d.tourTo || d.tourTo >= d.tourFrom, { message: "The tour can't end before it starts.", path: ["tourTo"] })
  .refine((d) => d.fareMinor + d.lodgingMinor + d.dailyAllowanceClaimedMinor > 0, { message: "Claim at least one amount.", path: ["fareMinor"] });

function lastKeyErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[issue.path.length - 1] ?? "form");
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

export type ClaimBodyResult = { ok: true; body: Record<string, unknown> } | { ok: false; errors: FieldErrors };

/** Builds the POST /claims (and /claims/entitlement-preview) body from the form, or explains what is wrong. */
export function buildClaimBody(s: ClaimFormState): ClaimBodyResult {
  const errors: FieldErrors = {};
  if (!s.employeeId || !/^[0-9a-f-]{36}$/i.test(s.employeeId)) errors.employeeId = "Choose the employee this claim is for.";
  let details: Record<string, unknown> = {};
  const m = (v: string) => rupeesToPaise(v) ?? NAN;
  const m0 = (v: string) => rupeesToPaiseAllowZero(v) ?? NAN;
  const n = (v: string) => wholeNumber(v) ?? NAN;

  if (s.claimType === "ltc") {
    const r = ltcSchema.safeParse({ ...s.ltc, travellers: n(s.ltc.travellers), actualFareMinor: m(s.ltc.actualFare), destination: s.ltc.destination.trim() || undefined });
    if (r.success) details = r.data;
    else Object.assign(errors, lastKeyErrors(r.error));
  } else if (s.claimType === "medical") {
    const r = medicalSchema.safeParse({ ...s.medical, billedMinor: m(s.medical.billed) });
    if (r.success) details = r.data;
    else Object.assign(errors, lastKeyErrors(r.error));
  } else if (s.claimType === "cea") {
    const r = ceaSchema.safeParse({
      childRef: s.cea.childRef,
      academicYear: s.cea.academicYear.trim(),
      tuitionFeesMinor: s.cea.tuitionFees.trim() ? m0(s.cea.tuitionFees) : 0,
      hostelExpenseMinor: s.cea.hostelExpense.trim() ? m0(s.cea.hostelExpense) : 0,
    });
    if (r.success) details = r.data;
    else Object.assign(errors, lastKeyErrors(r.error));
  } else {
    const r = tadaSchema.safeParse({
      tourFrom: s.tada.tourFrom,
      tourTo: s.tada.tourTo,
      purpose: s.tada.purpose,
      nights: n(s.tada.nights),
      fareMinor: s.tada.fare.trim() ? m0(s.tada.fare) : 0,
      lodgingMinor: s.tada.lodging.trim() ? m0(s.tada.lodging) : 0,
      dailyAllowanceClaimedMinor: s.tada.dailyAllowance.trim() ? m0(s.tada.dailyAllowance) : 0,
    });
    if (r.success) details = r.data;
    else Object.assign(errors, lastKeyErrors(r.error));
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  // JSON.stringify drops undefined, so an empty destination never reaches the strict schema.
  return { ok: true, body: { employeeId: s.employeeId, claimType: s.claimType, details } };
}

// ─── verify / sanction / payment ─────────────────────────────────────────────

export function validateClaimSanction(input: { approvedRupees: string; remarks: string }, entitlementMinor: number): { ok: true; body: Record<string, unknown> } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const body: Record<string, unknown> = {};
  if (input.approvedRupees.trim()) {
    const minor = rupeesToPaise(input.approvedRupees);
    if (minor === null) errors.approvedMinor = "Enter the approved amount in rupees, for example 4500.";
    else if (minor > entitlementMinor) errors.approvedMinor = "The approved amount can't be more than the entitlement worked out for this claim.";
    else body.approvedMinor = minor;
  }
  const remarks = input.remarks.trim();
  if (!remarks) errors.remarks = "Add a remark for the sanction record.";
  else if (remarks.length > 500) errors.remarks = "Keep the remark under 500 characters.";
  else body.remarks = remarks;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, body };
}

export function validatePaymentPeriod(period: string): string | null {
  return !period.trim() || PERIOD_RE.test(period.trim()) ? null : "Choose a month, for example 2027-02.";
}

// ─── entitlement rules (pay-level bands) ─────────────────────────────────────

export type RuleUnit = "money" | "count" | "text";

export const RULE_META: Record<string, { title: string; unit: RuleUnit; help: string }> = {
  LTC_FARE_CAP_HOMETOWN: { title: "LTC fare cap — home town", unit: "money", help: "Per traveller, round trip." },
  LTC_FARE_CAP_ALL_INDIA: { title: "LTC fare cap — anywhere in India", unit: "money", help: "Per traveller, round trip." },
  LTC_CLASS: { title: "LTC class of travel", unit: "text", help: "The class an employee at this pay level may travel in." },
  LTC_MAX_TRAVELLERS: { title: "LTC maximum travellers", unit: "count", help: "People who may travel on one claim." },
  LTC_BLOCK_LIMIT_HOMETOWN: { title: "LTC home-town journeys per 4-year block", unit: "count", help: "Journeys allowed in each block." },
  LTC_BLOCK_LIMIT_ALL_INDIA: { title: "LTC all-India journeys per 4-year block", unit: "count", help: "Journeys allowed in each block." },
  MEDICAL_WARD: { title: "Medical ward entitlement", unit: "text", help: "The ward an employee at this pay level is entitled to." },
  MEDICAL_PER_CLAIM_CAP: { title: "Medical cap per claim", unit: "money", help: "Leave the band empty of amounts only if there is no cap." },
  CEA_PER_CHILD_ANNUAL: { title: "Children's education allowance — per child a year", unit: "money", help: "Tuition reimbursement ceiling." },
  CEA_HOSTEL_PER_CHILD_ANNUAL: { title: "Hostel subsidy — per child a year", unit: "money", help: "Hostel reimbursement ceiling." },
  CEA_MAX_CHILDREN: { title: "Children's education — maximum children", unit: "count", help: "Children eligible each academic year." },
  TADA_DAILY_ALLOWANCE: { title: "Tour daily allowance", unit: "money", help: "Per day, by pay level." },
  TADA_LODGING_CAP_PER_NIGHT: { title: "Tour lodging cap", unit: "money", help: "Per night, by pay level." },
};
export const RULE_ORDER = Object.keys(RULE_META);

export interface BandDraft {
  from: string;
  to: string;
  value: string;
  text: string;
}

export type BandsResult = { ok: true; rows: Array<{ payLevelFrom: number; payLevelTo: number; value: number | null; textValue: string | null }> } | { ok: false; errors: string[] };

/** Mirrors setRuleBody: ordered, non-overlapping bands that together cover pay levels 1-18. */
export function validateBands(drafts: BandDraft[], unit: RuleUnit): BandsResult {
  const errors: string[] = [];
  const rows: Array<{ payLevelFrom: number; payLevelTo: number; value: number | null; textValue: string | null }> = [];
  if (drafts.length === 0) errors.push("Add at least one band.");
  drafts.forEach((d, i) => {
    const label = `Band ${i + 1}`;
    const from = wholeNumber(d.from);
    const to = wholeNumber(d.to);
    if (from === null || from < 1 || from > 18 || to === null || to < 1 || to > 18) {
      errors.push(`${label}: pay levels must be whole numbers from 1 to 18.`);
      return;
    }
    if (to < from) {
      errors.push(`${label}: the last level can't be lower than the first.`);
      return;
    }
    let value: number | null = null;
    let textValue: string | null = null;
    if (unit === "text") {
      textValue = d.text.trim() || null;
      if (!textValue) errors.push(`${label}: enter the entitlement text.`);
      else if (textValue.length > 120) errors.push(`${label}: keep the text under 120 characters.`);
    } else {
      const v = unit === "money" ? rupeesToPaiseAllowZero(d.value) : wholeNumber(d.value);
      if (v === null || v < 0 || v > MAX_MONEY_MINOR) errors.push(`${label}: enter ${unit === "money" ? "an amount in rupees" : "a whole number"}.`);
      else value = v;
    }
    rows.push({ payLevelFrom: from, payLevelTo: to, value, textValue });
  });
  if (errors.length === 0) {
    const sorted = [...rows].sort((a, b) => a.payLevelFrom - b.payLevelFrom);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.payLevelFrom <= sorted[i - 1]!.payLevelTo) errors.push("Pay-level bands overlap. Each level may appear in only one band.");
    }
    const covered = new Set<number>();
    for (const r of rows) for (let l = r.payLevelFrom; l <= r.payLevelTo; l++) covered.add(l);
    const missing: number[] = [];
    for (let l = 1; l <= 18; l++) if (!covered.has(l)) missing.push(l);
    if (missing.length) errors.push(`Bands must cover pay levels 1 to 18. Missing: ${missing.join(", ")}.`);
    if (rows.length > 18) errors.push("At most 18 bands.");
  }
  return errors.length ? { ok: false, errors: Array.from(new Set(errors)) } : { ok: true, rows };
}

export function validateChangeReason(reason: string): string | null {
  const t = reason.trim();
  if (t.length < 10) return "Explain the change in at least 10 characters. It is kept in the audit trail.";
  if (t.length > 500) return "Keep the reason under 500 characters.";
  return null;
}
