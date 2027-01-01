import { z } from "zod";
import { FEE_TYPES, CALC_METHODS, PAYMENT_MODES, ADJUSTMENT_KINDS, isValidIsoDate, MAX_PAISE } from "./domain.js";

const uuid = z.string().uuid();
const isoDate = z.string().trim().refine(isValidIsoDate, "must be a real YYYY-MM-DD date");
const code = z.string().trim().min(1).max(64);
export const idParam = z.object({ id: uuid });

/**
 * Money on the wire = a canonical decimal-digit STRING of whole paise (or a safe integer
 * number); never a float. It is normalised to a string so it survives JSON/queue transport
 * (BigInt is not JSON-serialisable) and is parsed to BigInt only inside the domain/consumer.
 */
export const paise = z.union([
  z.string().trim().regex(/^\d{1,19}$/, "must be a whole number of paise"),
  z.number().int().nonnegative().safe(),
]).transform((v) => String(v)).refine((s) => BigInt(s) <= MAX_PAISE, "amount out of range");
const positivePaise = paise.refine((s) => BigInt(s) > 0n, "must be greater than zero");

const idQueryOpt = z.union([z.literal("any"), uuid]).optional();
const boolQuery = z.enum(["true", "false"]).transform((v) => v === "true").optional();

// ── schedule ──
export const createScheduleBody = z.object({
  feeType: z.enum(FEE_TYPES),
  caseType: code.optional(),
  courtId: uuid.optional(),
  action: code.optional(),
  label: z.string().trim().min(1).max(200),
  calcMethod: z.enum(CALC_METHODS).default("flat"),
  baseMinor: paise.default("0"),
  unitMinor: paise.default("0"),
  rateBps: z.number().int().min(0).max(10000).default(0),
  minMinor: paise.default("0"),
  maxMinor: paise.optional(),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.optional(),
});
export type CreateScheduleBody = z.infer<typeof createScheduleBody>;

export const amendScheduleBody = z.object({
  label: z.string().trim().min(1).max(200).optional(),
  calcMethod: z.enum(CALC_METHODS).optional(),
  baseMinor: paise.optional(),
  unitMinor: paise.optional(),
  rateBps: z.number().int().min(0).max(10000).optional(),
  minMinor: paise.optional(),
  maxMinor: paise.nullable().optional(),
  effectiveTo: isoDate.nullable().optional(),
  active: z.boolean().optional(),
  expectedVersion: z.coerce.number().int().min(1),
});
export type AmendScheduleBody = z.infer<typeof amendScheduleBody>;

export const listSchedulesQuery = z.object({
  feeType: z.enum(FEE_TYPES).optional(),
  includeInactive: boolQuery,
  asOf: isoDate.optional(),
});

// ── compute / assess ──
const computeFields = {
  feeType: z.enum(FEE_TYPES),
  caseType: code.optional(),
  courtId: uuid.optional(),
  action: code.optional(),
  quantity: z.coerce.number().int().min(1).max(100000).default(1),
  claimValueMinor: paise.optional(),
  asOf: isoDate.optional(),
};
export const computeQuery = z.object(computeFields);
export type ComputeQuery = z.infer<typeof computeQuery>;

export const assessBody = z.object({
  ...computeFields,
  caseId: uuid.optional(),
  refType: z.enum(["filing", "appeal", "copy", "process", "inspection", "penalty", "cost", "other"]).default("other"),
  refId: uuid.optional(),
});
export type AssessBody = z.infer<typeof assessBody>;

export const listAssessmentsQuery = z.object({
  caseId: uuid.optional(),
  status: z.enum(["assessed", "partially_paid", "paid", "exempted", "waived", "refunded"]).optional(),
  courtId: idQueryOpt,
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// ── payment / reconcile ──
export const recordPaymentBody = z.object({
  amountMinor: positivePaise,
  mode: z.enum(PAYMENT_MODES),
  /** The payer-side reference (challan no / gateway txn id / DD no) — also the idempotency key. */
  paymentRef: z.string().trim().min(1).max(128),
  /** Treasury/bank reference by id (no treasury call is made here — integration deferred). */
  treasuryRef: z.string().trim().min(1).max(128).optional(),
});
export type RecordPaymentBody = z.infer<typeof recordPaymentBody>;

export const reconcileBody = z.object({
  statementMinor: paise,
  treasuryRef: z.string().trim().min(1).max(128).optional(),
  expectedVersion: z.coerce.number().int().min(1),
});
export type ReconcileBody = z.infer<typeof reconcileBody>;

// ── adjustments ──
export const requestAdjustmentBody = z.object({
  kind: z.enum(ADJUSTMENT_KINDS),
  /** Legal basis / category (statutory exemption, indigent person, excess collection …). */
  basis: code,
  reason: z.string().trim().min(3).max(1000),
  /** exemption/waiver: omitted = the whole outstanding balance. refund: required. */
  amountMinor: positivePaise.optional(),
  /** refund only: the payment being refunded. */
  paymentId: uuid.optional(),
}).superRefine((b, ctx) => {
  if (b.kind === "refund") {
    if (!b.paymentId) ctx.addIssue({ code: "custom", path: ["paymentId"], message: "paymentId is required for a refund" });
    if (!b.amountMinor) ctx.addIssue({ code: "custom", path: ["amountMinor"], message: "amountMinor is required for a refund" });
  } else if (b.paymentId) {
    ctx.addIssue({ code: "custom", path: ["paymentId"], message: "paymentId applies to a refund only" });
  }
});
export type RequestAdjustmentBody = z.infer<typeof requestAdjustmentBody>;

export const decideAdjustmentBody = z.object({
  decision: z.enum(["approved", "rejected"]),
  remarks: z.string().trim().max(1000).optional(),
  expectedVersion: z.coerce.number().int().min(1),
});
export type DecideAdjustmentBody = z.infer<typeof decideAdjustmentBody>;
