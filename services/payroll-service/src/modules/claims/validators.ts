import { z } from "zod";
import { RULE_CODES } from "./entitlement-rules.js";

const MAX_MONEY_MINOR = 10_000_000_000; // Rs 10 crore in paise
const money = z.number().int().positive().max(MAX_MONEY_MINOR);
const money0 = z.number().int().min(0).max(MAX_MONEY_MINOR);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "must be YYYY-MM");

const ltc = z.object({
  claimType: z.literal("ltc"),
  details: z.object({
    journeyType: z.enum(["hometown", "all_india"]), journeyDate: date, travellers: z.number().int().min(1).max(10),
    actualFareMinor: money, destination: z.string().trim().max(120).optional(),
  }).strict(),
});
const medical = z.object({
  claimType: z.literal("medical"),
  details: z.object({
    patientRelation: z.enum(["self", "spouse", "child", "parent"]), treatmentFrom: date, treatmentTo: date,
    hospital: z.string().trim().min(1).max(160), billedMinor: money,
  }).strict(),
});
const cea = z.object({
  claimType: z.literal("cea"),
  details: z.object({
    childRef: z.string().trim().min(1).max(80).transform((s) => s.toLowerCase().replace(/\s+/g, " ")),
    academicYear: z.string().regex(/^\d{4}-\d{2}$/, "must be YYYY-YY")
      .refine((y) => (Number(y.slice(0, 4)) + 1) % 100 === Number(y.slice(5)), { message: "academic year must be two consecutive years, e.g. 2025-26" }),
    tuitionFeesMinor: money0, hostelExpenseMinor: money0.default(0),
  }).strict().refine((d) => d.tuitionFeesMinor + d.hostelExpenseMinor > 0, { message: "claim at least one of tuition fees or hostel expense" }),
});
const tada = z.object({
  claimType: z.literal("tada"),
  details: z.object({
    tourFrom: date, tourTo: date, purpose: z.string().trim().min(1).max(300), nights: z.number().int().min(0).max(120),
    fareMinor: money0, lodgingMinor: money0, dailyAllowanceClaimedMinor: money0,
  }).strict().refine((d) => d.fareMinor + d.lodgingMinor + d.dailyAllowanceClaimedMinor > 0, { message: "claim at least one amount" }),
});

export const submitClaimBody = z.intersection(
  z.object({ employeeId: z.string().uuid() }),
  z.discriminatedUnion("claimType", [ltc, medical, cea, tada]),
);
export type SubmitClaimBody = z.infer<typeof submitClaimBody>;

export const verifyClaimBody = z.object({ note: z.string().trim().max(500).optional() }).strict();
export const sanctionClaimBody = z.object({
  /** Defaults to the computed entitlement; may be lower, never higher. */
  approvedMinor: z.number().int().positive().max(MAX_MONEY_MINOR).optional(),
  remarks: z.string().trim().min(1).max(500),
}).strict();
export const rejectClaimBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export const recordPaymentBody = z.object({ period: period.optional() }).strict();
export type VerifyClaimBody = z.infer<typeof verifyClaimBody>;
export type SanctionClaimBody = z.infer<typeof sanctionClaimBody>;
export type RejectClaimBody = z.infer<typeof rejectClaimBody>;
export type RecordPaymentBody = z.infer<typeof recordPaymentBody>;

export const idParam = z.object({ id: z.string().uuid() });
export const listQuery = z.object({
  empId: z.string().uuid().optional(),
  status: z.enum(["submitted", "verified", "sanctioned", "rejected", "payment_recorded"]).optional(),
  claimType: z.enum(["ltc", "medical", "cea", "tada"]).optional(),
});
export const ruleCodeParam = z.object({ code: z.enum(RULE_CODES) });
export const setRuleBody = z.object({
  rows: z.array(z.object({
    payLevelFrom: z.number().int().min(1).max(18), payLevelTo: z.number().int().min(1).max(18),
    value: z.number().int().min(0).max(MAX_MONEY_MINOR).nullable(), textValue: z.string().trim().min(1).max(120).nullable(),
  }).strict().refine((r) => r.payLevelTo >= r.payLevelFrom, { message: "payLevelTo must be >= payLevelFrom" })
    .refine((r) => r.value !== null || r.textValue !== null, { message: "a row needs a value or a textValue" })).min(1).max(18),
  changeReason: z.string().trim().min(10).max(500),
}).strict().superRefine((b, ctx) => {
  // Bands of one rule must not overlap: a pay level maps to exactly one row.
  const sorted = [...b.rows].sort((x, y) => x.payLevelFrom - y.payLevelFrom);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.payLevelFrom <= sorted[i - 1]!.payLevelTo) ctx.addIssue({ code: "custom", message: "pay-level bands overlap", path: ["rows"] });
  }
  // A rule override REPLACES the defaults wholesale, so it must cover every pay level 1-18 or entitlement cannot be computed.
  const covered = new Set<number>();
  for (const r of b.rows) for (let l = r.payLevelFrom; l <= r.payLevelTo; l++) covered.add(l);
  const missing: number[] = [];
  for (let l = 1; l <= 18; l++) if (!covered.has(l)) missing.push(l);
  if (missing.length > 0) ctx.addIssue({ code: "custom", message: `bands must cover pay levels 1-18; missing: ${missing.join(", ")}`, path: ["rows"] });
});
export type SetRuleBody = z.infer<typeof setRuleBody>;
