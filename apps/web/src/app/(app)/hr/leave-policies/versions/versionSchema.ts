/**
 * Local mirror of hrms-service leave/policy-version-validators.ts (proposeVersionBody) PLUS the route's
 * pre-checks (effective date must be after the latest existing version and not in the past), so a doomed
 * proposal is caught in the form instead of after a round trip. The service stays the authority.
 */
import { z } from "zod";
import type { AccrualFrequency, EncashmentRule, ProposeVersionPayload } from "./_data/types";

export interface ProposeFormValues {
  leaveTypeCode: string;
  effectiveFrom: string;
  accrualFrequency: AccrualFrequency;
  accrualPerPeriod: string;
  accrualPerCompletedMonth: string;
  maxDaysPerYear: string;
  maxAccumulation: string;
  carryForward: boolean;
  carryForwardCap: string;
  encashmentRule: EncashmentRule;
  encashmentMaxDays: string;
  minServiceMonths: string;
  countMethod: "calendar" | "working_days";
  maxContinuousDays: string;
  sandwichRule: boolean;
  prefixSuffixRule: boolean;
  halfPayConversionRatio: string;
  reason: string;
}

export const EMPTY_PROPOSE: ProposeFormValues = {
  leaveTypeCode: "",
  effectiveFrom: "",
  accrualFrequency: "none",
  accrualPerPeriod: "0",
  accrualPerCompletedMonth: "0",
  maxDaysPerYear: "0",
  maxAccumulation: "0",
  carryForward: false,
  carryForwardCap: "",
  encashmentRule: "none",
  encashmentMaxDays: "0",
  minServiceMonths: "0",
  countMethod: "calendar",
  maxContinuousDays: "1",
  sandwichRule: false,
  prefixSuffixRule: false,
  halfPayConversionRatio: "",
  reason: "",
};

const body = z
  .object({
    leaveTypeCode: z.string().regex(/^[A-Z0-9_]{1,16}$/, "Pick a leave type."),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date the version takes effect."),
    accrualFrequency: z.enum(["none", "monthly", "half_yearly", "yearly"]),
    accrualPerPeriod: z.number({ invalid_type_error: "Enter a number." }).min(0, "Cannot be negative.").max(366, "At most 366."),
    accrualPerCompletedMonth: z.number({ invalid_type_error: "Enter a number." }).min(0).max(31, "At most 31."),
    maxDaysPerYear: z.number({ invalid_type_error: "Enter a whole number." }).int("Enter a whole number.").min(0).max(730, "At most 730."),
    maxAccumulation: z.number({ invalid_type_error: "Enter a whole number." }).int("Enter a whole number.").min(0).max(20000, "At most 20000."),
    carryForward: z.boolean(),
    carryForwardCap: z.number({ invalid_type_error: "Enter a whole number." }).int("Enter a whole number.").min(0).max(20000).nullable(),
    encashmentRule: z.enum(["none", "on_retirement", "in_service", "any"]),
    encashmentMaxDays: z.number({ invalid_type_error: "Enter a whole number." }).int("Enter a whole number.").min(0).max(20000),
    minServiceMonths: z.number({ invalid_type_error: "Enter a whole number." }).int("Enter a whole number.").min(0).max(600, "At most 600."),
    countMethod: z.enum(["calendar", "working_days"]),
    maxContinuousDays: z.number({ invalid_type_error: "Enter a whole number." }).int("Enter a whole number.").min(1, "At least 1.").max(730, "At most 730."),
    sandwichRule: z.boolean(),
    prefixSuffixRule: z.boolean(),
    halfPayConversionRatio: z.number({ invalid_type_error: "Enter a number." }).min(0).max(10, "At most 10.").nullable(),
    reason: z.string().trim().min(10, "Give a reason of at least 10 characters.").max(500, "Keep the reason within 500 characters."),
  })
  .superRefine((v, ctx) => {
    if (v.encashmentRule === "none" && v.encashmentMaxDays > 0)
      ctx.addIssue({ code: "custom", path: ["encashmentMaxDays"], message: "Must be 0 when encashment is not allowed." });
    if (v.carryForwardCap != null && !v.carryForward)
      ctx.addIssue({ code: "custom", path: ["carryForwardCap"], message: "A carry-forward cap needs carry-forward to be on." });
    if (v.carryForwardCap != null && v.carryForwardCap > v.maxAccumulation)
      ctx.addIssue({ code: "custom", path: ["carryForwardCap"], message: "Cannot exceed the maximum accumulation." });
  });

const toNum = (s: string): number => (s.trim() === "" ? Number.NaN : Number(s));

export type ValidateResult = { ok: true; data: ProposeVersionPayload } | { ok: false; errors: Record<string, string> };

export function validatePropose(v: ProposeFormValues, ctx: { latestEffectiveFrom: string | null; today: string }): ValidateResult {
  const parsed = body.safeParse({
    leaveTypeCode: v.leaveTypeCode.trim().toUpperCase(),
    effectiveFrom: v.effectiveFrom,
    accrualFrequency: v.accrualFrequency,
    accrualPerPeriod: toNum(v.accrualPerPeriod),
    accrualPerCompletedMonth: v.accrualPerCompletedMonth.trim() === "" ? 0 : toNum(v.accrualPerCompletedMonth),
    maxDaysPerYear: toNum(v.maxDaysPerYear),
    maxAccumulation: toNum(v.maxAccumulation),
    carryForward: v.carryForward,
    carryForwardCap: v.carryForwardCap.trim() === "" ? null : toNum(v.carryForwardCap),
    encashmentRule: v.encashmentRule,
    encashmentMaxDays: v.encashmentMaxDays.trim() === "" ? 0 : toNum(v.encashmentMaxDays),
    minServiceMonths: v.minServiceMonths.trim() === "" ? 0 : toNum(v.minServiceMonths),
    countMethod: v.countMethod,
    maxContinuousDays: toNum(v.maxContinuousDays),
    sandwichRule: v.sandwichRule,
    prefixSuffixRule: v.prefixSuffixRule,
    halfPayConversionRatio: v.halfPayConversionRatio.trim() === "" ? null : toNum(v.halfPayConversionRatio),
    reason: v.reason,
  });
  const errors: Record<string, string> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      if (!(key in errors)) errors[key] = issue.message;
    }
  }
  if (!errors.effectiveFrom && v.effectiveFrom) {
    if (v.effectiveFrom < ctx.today) errors.effectiveFrom = "A policy version cannot take effect in the past. Pick today or a later date.";
    else if (ctx.latestEffectiveFrom && v.effectiveFrom <= ctx.latestEffectiveFrom)
      errors.effectiveFrom = `A new version must take effect after the latest existing version (${ctx.latestEffectiveFrom}).`;
  }
  if (Object.keys(errors).length > 0 || !parsed.success) return { ok: false, errors };
  return { ok: true, data: parsed.data as ProposeVersionPayload };
}
