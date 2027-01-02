import { z } from "zod";
import { PERIOD_RE } from "./policy.js";

// Same real-world ceiling the flat-loan module uses: keeps a JSON number far inside Postgres bigint.
const MAX_MONEY_MINOR = 10_000_000_000; // Rs 10 crore in paise
const period = z.string().regex(PERIOD_RE, "must be YYYY-MM");

export const applyAdvanceBody = z.object({
  employeeId: z.string().uuid(),
  typeCode: z.string().trim().min(1).max(32),
  requestedMinor: z.number().int().positive().max(MAX_MONEY_MINOR),
  principalInstalments: z.number().int().positive().max(360),
  purpose: z.string().trim().max(500).optional(),
}).strict();
export type ApplyAdvanceBody = z.infer<typeof applyAdvanceBody>;

export const sanctionAdvanceBody = z.object({
  /** Defaults to the requested amount; may be lower, never higher. */
  sanctionedMinor: z.number().int().positive().max(MAX_MONEY_MINOR).optional(),
  principalInstalments: z.number().int().positive().max(360).optional(),
  interestInstalments: z.number().int().min(1).max(120).optional(),
  remarks: z.string().trim().min(1).max(500),
}).strict();
export type SanctionAdvanceBody = z.infer<typeof sanctionAdvanceBody>;

export const rejectAdvanceBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export type RejectAdvanceBody = z.infer<typeof rejectAdvanceBody>;

export const disburseAdvanceBody = z.object({
  /** First payroll period to recover from (YYYY-MM); default: the month after disbursal. */
  recoveryStartPeriod: period.optional(),
  reason: z.string().trim().max(500).optional(),
}).strict();
export type DisburseAdvanceBody = z.infer<typeof disburseAdvanceBody>;

export const forecloseAdvanceBody = z.discriminatedUnion("mode", [
  /** The employee pays the balance by challan / cash; the receipt reference is mandatory. */
  z.object({ mode: z.literal("lump_sum"), receiptRef: z.string().trim().min(1).max(128), period: period.optional(), reason: z.string().trim().min(3).max(500) }).strict(),
  /** The balance is collapsed into one principal + one interest instalment the next payroll run recovers. */
  z.object({ mode: z.literal("payroll"), period: period.optional(), reason: z.string().trim().min(3).max(500) }).strict(),
]);
export type ForecloseAdvanceBody = z.infer<typeof forecloseAdvanceBody>;

export const idParam = z.object({ id: z.string().uuid() });
export const codeParam = z.object({ code: z.string().trim().min(1).max(32).regex(/^[a-z][a-z0-9_]*$/) });
export const listQuery = z.object({
  empId: z.string().uuid().optional(),
  status: z.enum(["applied", "sanctioned", "rejected", "disbursed", "closed"]).optional(),
});
export const recoveriesQuery = z.object({ period });

export const setAdvanceTypeBody = z.object({
  name: z.string().trim().min(1).max(100),
  interestRateBps: z.number().int().min(0).max(10_000),
  maxPrincipalMinor: z.number().int().positive().max(MAX_MONEY_MINOR).nullable(),
  maxBasicMultiple: z.number().int().positive().max(1200).nullable(),
  maxPrincipalInstalments: z.number().int().positive().max(360),
  maxInterestInstalments: z.number().int().min(0).max(120),
  oneActivePerType: z.boolean(),
  active: z.boolean(),
  changeReason: z.string().trim().min(10).max(500),
}).strict().refine((b) => b.interestRateBps > 0 || b.maxInterestInstalments === 0, {
  message: "an interest-free type cannot have interest instalments", path: ["maxInterestInstalments"],
}).refine((b) => b.interestRateBps === 0 || b.maxInterestInstalments >= 1, {
  // Otherwise the schedule would carry no interest rows and the interest would be silently forgiven.
  message: "an interest-bearing type needs at least one interest instalment", path: ["maxInterestInstalments"],
});
export type SetAdvanceTypeBody = z.infer<typeof setAdvanceTypeBody>;
