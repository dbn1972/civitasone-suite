/**
 * Local mirrors of hrms-service pension/case-validators.ts (openCaseBody, recalcCaseBody, revisionBody,
 * familyAwardBody). Money inputs are typed in rupees and converted to integer paise with lib/money (string parse,
 * no float multiply).
 */
import { z } from "zod";
import { minorToSafeNumber, rupeesToMinorString } from "@/lib/money";
import type { OpenCasePayload } from "./client";
import type { Relationship, RetirementType } from "./types";

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.");
const n = (s: string): number => (s.trim() === "" ? Number.NaN : Number(s));

export interface CaseFormValues {
  employeeId: string;
  retirementType: RetirementType;
  retirementDate: string;
  daRatePct: string;
  commutePct: string;
  elBalanceDays: string;
  ageNextBirthday: string;
  avgEmolumentsRupees: string;
}

export const EMPTY_CASE: CaseFormValues = {
  employeeId: "",
  retirementType: "superannuation",
  retirementDate: "",
  daRatePct: "50",
  commutePct: "40",
  elBalanceDays: "0",
  ageNextBirthday: "",
  avgEmolumentsRupees: "",
};

const caseBody = z.object({
  employeeId: z.string().uuid("Pick the employee."),
  retirementType: z.enum(["superannuation", "voluntary", "premature"]),
  retirementDate: iso,
  daRatePct: z.number({ invalid_type_error: "Enter a percentage." }).min(0, "Cannot be negative.").max(500, "At most 500."),
  commutePct: z.number({ invalid_type_error: "Enter a percentage." }).min(0, "Cannot be negative.").max(40, "Commutation is capped at 40 percent."),
  elBalanceDays: z.number({ invalid_type_error: "Enter a whole number of days." }).int("Enter a whole number of days.").min(0).max(100000),
});

type Errors = Record<string, string>;
function collect(issues: z.ZodIssue[]): Errors {
  const e: Errors = {};
  for (const i of issues) {
    const k = String(i.path[0] ?? "form");
    if (!(k in e)) e[k] = i.message;
  }
  return e;
}

/** Shared optional fields: age next birthday (40..80) and average emoluments in rupees. */
function optionalExtras(v: CaseFormValues, errors: Errors): { ageNextBirthday?: number; avgEmolumentsMinor?: number } {
  const out: { ageNextBirthday?: number; avgEmolumentsMinor?: number } = {};
  if (v.ageNextBirthday.trim() !== "") {
    const a = Number(v.ageNextBirthday);
    if (!Number.isInteger(a) || a < 40 || a > 80) errors.ageNextBirthday = "Enter a whole age between 40 and 80.";
    else out.ageNextBirthday = a;
  }
  if (v.avgEmolumentsRupees.trim() !== "") {
    const m = rupeesToMinorString(v.avgEmolumentsRupees, { allowZero: true });
    const safe = m === null ? null : minorToSafeNumber(m);
    if (safe === null) errors.avgEmolumentsRupees = "Enter an amount in rupees, with at most two decimals.";
    else out.avgEmolumentsMinor = safe;
  }
  return out;
}

export function validateCase(v: CaseFormValues): { ok: true; data: OpenCasePayload } | { ok: false; errors: Errors } {
  const r = caseBody.safeParse({
    employeeId: v.employeeId,
    retirementType: v.retirementType,
    retirementDate: v.retirementDate,
    daRatePct: n(v.daRatePct),
    commutePct: n(v.commutePct),
    elBalanceDays: n(v.elBalanceDays),
  });
  const errors: Errors = r.success ? {} : collect(r.error.issues);
  const extras = optionalExtras(v, errors);
  if (!r.success || Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, data: { ...r.data, ...extras } };
}

/** Recalculate: same fields minus the employee; everything is re-sent so the recompute is explicit. */
export function validateRecalc(v: CaseFormValues): { ok: true; data: Omit<OpenCasePayload, "employeeId"> } | { ok: false; errors: Errors } {
  const r = validateCase({ ...v, employeeId: "00000000-0000-4000-8000-000000000000" });
  if (!r.ok) return r;
  const { employeeId: _ignored, ...rest } = r.data;
  void _ignored;
  return { ok: true, data: rest };
}

/** "2.57" -> 25700 (basis points of 1.00) using digit arithmetic only. Null when malformed or out of 10000..50000. */
export function factorToBps(input: string): number | null {
  const m = /^(\d{1,2})(?:\.(\d{1,4}))?$/.exec(input.trim());
  if (!m) return null;
  const whole = Number.parseInt(m[1]!, 10);
  const frac = Number.parseInt((m[2] ?? "").padEnd(4, "0"), 10);
  const bps = whole * 10000 + frac;
  return bps >= 10000 && bps <= 50000 ? bps : null;
}

export interface RevisionFormValues { eventCode: string; effectiveFrom: string; factor: string; reason: string }

export function validateRevision(v: RevisionFormValues, retirementDate: string):
  | { ok: true; data: { eventCode: string; effectiveFrom: string; fitmentFactorBps: number; reason: string } }
  | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const code = v.eventCode.trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,32}$/.test(code)) errors.eventCode = "Use 2 to 32 letters, digits or underscores, for example 8TH_CPC.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.effectiveFrom)) errors.effectiveFrom = "Pick the date the revision takes effect.";
  else if (retirementDate && v.effectiveFrom < retirementDate) errors.effectiveFrom = "A revision cannot take effect before the retirement date.";
  const bps = factorToBps(v.factor);
  if (bps === null) errors.factor = "Enter a fitment factor between 1.00 and 5.00, for example 2.57.";
  const reason = v.reason.trim();
  if (reason.length < 10) errors.reason = "Give a reason of at least 10 characters.";
  else if (reason.length > 500) errors.reason = "Keep the reason within 500 characters.";
  if (Object.keys(errors).length > 0 || bps === null) return { ok: false, errors };
  return { ok: true, data: { eventCode: code, effectiveFrom: v.effectiveFrom, fitmentFactorBps: bps, reason } };
}

export interface FamilyFormValues { employeeId: string; beneficiaryName: string; relationship: Relationship; deathDate: string }

export function validateFamily(v: FamilyFormValues, today: string):
  | { ok: true; data: { employeeId: string; beneficiaryName: string; relationship: Relationship; deathDate: string } }
  | { ok: false; errors: Errors } {
  const r = z
    .object({
      employeeId: z.string().uuid("Pick the deceased employee."),
      beneficiaryName: z.string().trim().min(2, "Enter the beneficiary's name (at least 2 characters).").max(120, "At most 120 characters."),
      relationship: z.enum(["spouse", "child", "parent", "dependent_other"]),
      deathDate: iso,
    })
    .safeParse(v);
  if (!r.success) return { ok: false, errors: collect(r.error.issues) };
  if (r.data.deathDate > today) return { ok: false, errors: { deathDate: "The date of death cannot be in the future." } };
  return { ok: true, data: r.data };
}
