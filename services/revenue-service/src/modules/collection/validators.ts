import { z } from "zod";
import { bigintString } from "../../shared/validators.js";
import { ALL_CHANNELS } from "./domain.js";

export const createReceiptBody = z.object({
  assesseeId: z.string().uuid(),
  demandId: z.string().uuid(),
  amountMinor: bigintString,
  channel: z.enum(ALL_CHANNELS),
  // max 50 = bbps_txn_id budget: a gateway-channel reference becomes the BBPS txn id it is confirmed against.
  reference: z.string().min(1).max(50),
  instrumentNo: z.string().optional(),
  bankName: z.string().optional(),
});

export const createRefundBody = z.object({
  receiptId: z.string().uuid(),
  reason: z.string().min(1).max(500),
  // Owner decision #1 (2026-10-26): partial refunds are allowed. Optional; when
  // omitted the refund is the full receipt amount. Range-checked against the
  // refundable balance in the route (and again in the consumer).
  amountMinor: bigintString.optional(),
});

export const refundDecideBody = z.object({
  approve: z.boolean(),
  reason: z.string().optional(),
});

/**
 * GAP-REVENUE-REFUNDS-01: query for the refund register list — pagination plus
 * an optional status filter (e.g. ?status=pending). Status is constrained to
 * the real collection.refunds enum so a typo can't silently return nothing.
 */
export const refundListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  // "live" = every refund that still occupies its receipt (status <> 'rejected'),
  // matching the uq_refunds_tenant_receipt_live partial unique index.
  status: z.enum(["pending", "approved", "rejected", "processed", "live"]).optional(),
  // Narrow to one assessee so the raise-refund form can flag already-refunded receipts.
  assesseeId: z.string().uuid().optional(),
});

export const createBatchReceiptBody = z.object({
  assesseeId: z.string().uuid(),
  demandIds: z.array(z.string().uuid()).min(1).max(20),
  amountMinor: bigintString,
  channel: z.enum(ALL_CHANNELS),
  // max 50 = bbps_txn_id budget: a gateway-channel reference becomes the BBPS txn id it is confirmed against.
  reference: z.string().min(1).max(50),
  instrumentNo: z.string().optional(),
  bankName: z.string().optional(),
});

export const createAdjustmentBody = z.object({
  assesseeId: z.string().uuid(),
  fromDemandId: z.string().uuid(),
  toDemandId: z.string().uuid(),
  amountMinor: bigintString,
  reason: z.string().min(1).max(500),
});

/**
 * GAP-REVENUE-ADJUSTMENTS-01: a checker approves or rejects a pending balance
 * transfer. Mirrors refundDecideBody — the server enforces maker!=checker.
 */
export const adjustmentDecideBody = z.object({
  approve: z.boolean(),
  reason: z.string().max(500).optional(),
});

/**
 * GAP-REVENUE-ADJUSTMENTS-01: query for the adjustment approval queue —
 * pagination plus an optional status filter (e.g. ?status=pending so a checker
 * can find transfers awaiting approval without being handed a UUID). Status is
 * constrained to the collection.adjustments lifecycle so a typo can't silently
 * return nothing.
 */
export const adjustmentListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.enum(["pending", "approved", "rejected"]).optional(),
});
