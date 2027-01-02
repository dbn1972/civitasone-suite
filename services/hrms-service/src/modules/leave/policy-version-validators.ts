import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD").refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, "must be a real calendar date");

export const leaveTypeCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{1,16}$/, "a leave type code is 1-16 letters, digits or underscores");

/** POST /v1/hrms/admin/leave-policy-versions -- a NEW version (it never edits an existing one). */
export const proposeVersionBody = z.object({
  leaveTypeCode: leaveTypeCodeSchema,
  effectiveFrom: isoDate,
  accrualFrequency: z.enum(["none", "monthly", "half_yearly", "yearly"]),
  accrualPerPeriod: z.number().min(0).max(366),
  accrualPerCompletedMonth: z.number().min(0).max(31).default(0),
  maxDaysPerYear: z.number().int().min(0).max(730),
  maxAccumulation: z.number().int().min(0).max(20000),
  carryForward: z.boolean(),
  carryForwardCap: z.number().int().min(0).max(20000).nullable().default(null),
  encashmentRule: z.enum(["none", "on_retirement", "in_service", "any"]),
  encashmentMaxDays: z.number().int().min(0).max(20000).default(0),
  minServiceMonths: z.number().int().min(0).max(600).default(0),
  countMethod: z.enum(["calendar", "working_days"]),
  maxContinuousDays: z.number().int().min(1).max(730),
  sandwichRule: z.boolean().default(false),
  prefixSuffixRule: z.boolean().default(false),
  halfPayConversionRatio: z.number().min(0).max(10).nullable().default(null),
  reason: z.string().trim().min(10, "give a reason of at least 10 characters").max(500),
}).strict().superRefine((v, ctx) => {
  if (v.encashmentRule === "none" && v.encashmentMaxDays > 0) ctx.addIssue({ code: "custom", path: ["encashmentMaxDays"], message: "must be 0 when encashment is not allowed" });
  if (v.carryForwardCap != null && !v.carryForward) ctx.addIssue({ code: "custom", path: ["carryForwardCap"], message: "a carry-forward cap needs carry-forward to be on" });
  if (v.carryForwardCap != null && v.carryForwardCap > v.maxAccumulation) ctx.addIssue({ code: "custom", path: ["carryForwardCap"], message: "cannot exceed the max accumulation" });
});
export type ProposeVersionBody = z.infer<typeof proposeVersionBody>;

export const decideVersionBody = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(500).nullable().default(null),
}).strict();

export const versionListQuery = z.object({ leaveTypeCode: leaveTypeCodeSchema.optional() });
export const resolveQuery = z.object({ leaveTypeCode: leaveTypeCodeSchema, asOf: isoDate.optional() });
