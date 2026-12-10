/**
 * Collection domain — pure functions for receipt, refund, and adjustment logic.
 *
 * _Requirements: SVC-133, SVC-135_
 */

import { DomainError, assertMakerChecker } from "../rate-engine/domain.js";

export { DomainError, assertMakerChecker };

/**
 * MUN-09 / DEF-02: receipt channels split by WHO confirms the money.
 *
 * IMMEDIATE (over-the-counter): the officer physically holds the cash / cheque /
 * demand draft / POS slip, so the receipt is booked on entry (cheque/dd are
 * cleared later by bank reconciliation, unchanged).
 *
 * GATEWAY: the money moves through an external rail (BBPS, online/UPI/net
 * banking/card). A typed reference proves nothing, so these are never captured
 * from the request - only the signature-verified gateway callback books them.
 * Mirrors apps/web/src/lib/revenue/channels.ts (REVENUE_CHANNELS + BBPS_CHANNELS).
 */
export const IMMEDIATE_CHANNELS = ["counter", "cheque", "dd", "pos"] as const;
export const GATEWAY_CHANNELS = ["bbps", "online", "upi", "netbanking", "card"] as const;
export const ALL_CHANNELS = [...IMMEDIATE_CHANNELS, ...GATEWAY_CHANNELS] as const;

export type Channel = (typeof ALL_CHANNELS)[number];

/** Fail closed: anything that is not a known over-the-counter channel needs gateway confirmation. */
export function requiresGatewayConfirmation(channel: string): boolean {
  return !(IMMEDIATE_CHANNELS as readonly string[]).includes(channel);
}

/** Indian financial year (Apr-Mar) of a date, e.g. 2026-12-10 -> "2026-27". */
export function financialYearOf(date: Date): string {
  const y = date.getUTCFullYear();
  const start = date.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export interface ReceiptInput {
  assesseeId: string;
  demandId: string;
  amountMinor: bigint;
  channel: Channel;
  reference?: string;
  instrumentNo?: string;
  bankName?: string;
}

export interface RefundInput {
  receiptId: string;
  assesseeId: string;
  amountMinor: bigint;
  reason: string;
  makerUserId: string;
}

export interface AdjustmentInput {
  assesseeId: string;
  fromDemandId: string;
  toDemandId: string;
  amountMinor: bigint;
  reason: string;
}

/**
 * Validate receipt: amount must be positive, must not exceed demand balance.
 */
export function validateReceipt(input: ReceiptInput, demandBalance: bigint): void {
  if (input.amountMinor <= 0n) {
    throw new DomainError("INVALID_AMOUNT", "Receipt amount must be positive");
  }
  if (input.amountMinor > demandBalance) {
    throw new DomainError(
      "OVERPAYMENT",
      `Receipt ${input.amountMinor.toString()} exceeds demand balance ${demandBalance.toString()}. Use credit mechanism for advance.`,
    );
  }
}

/**
 * Validate refund: amount must be positive, must not exceed original receipt.
 */
export function validateRefund(refundAmount: bigint, receiptAmount: bigint): void {
  if (refundAmount <= 0n) {
    throw new DomainError("INVALID_AMOUNT", "Refund amount must be positive");
  }
  if (refundAmount > receiptAmount) {
    throw new DomainError(
      "REFUND_EXCEEDS_RECEIPT",
      `Refund ${refundAmount.toString()} exceeds receipt ${receiptAmount.toString()}`,
    );
  }
}

/**
 * Validate adjustment: amount must be positive, from and to demands must differ.
 */
/**
 * Owner decision #5 (GAP-REVENUE-ADJUSTMENTS-03): only PRINCIPAL is movable
 * between demands; the penalty and interest charged on a demand stay with it.
 * The cap is the LIVE DCB outstanding of the source demand less the charges
 * that must stay behind (floored at zero).
 *
 * `retained` is the penalty/interest part of the demand, derived from the
 * demand's own arithmetic (net = principal - rebate + charges, so charges =
 * net - principal + rebate). Summing the penalty and interest columns would
 * double count: the rate engine books the overdue interest AS the penalty
 * (penalty === interest), and net includes it once.
 */
export function movablePrincipal(outstanding: bigint, retained: bigint): bigint {
  const movable = outstanding - retained;
  return movable > 0n ? movable : 0n;
}

export function validateAdjustment(input: AdjustmentInput, fromBalance: bigint, movableMinor?: bigint): void {
  if (input.amountMinor <= 0n) {
    throw new DomainError("INVALID_AMOUNT", "Adjustment amount must be positive");
  }
  if (input.fromDemandId === input.toDemandId) {
    throw new DomainError("SAME_DEMAND", "Cannot adjust between the same demand");
  }
  if (input.amountMinor > fromBalance) {
    throw new DomainError(
      "ADJUSTMENT_EXCEEDS_BALANCE",
      `Adjustment ${input.amountMinor.toString()} exceeds from-demand balance ${fromBalance.toString()}`,
    );
  }
  if (movableMinor !== undefined && input.amountMinor > movableMinor) {
    throw new DomainError(
      "ADJUSTMENT_EXCEEDS_MOVABLE",
      `Adjustment ${input.amountMinor.toString()} exceeds the movable principal ${movableMinor.toString()} (penalty and interest stay with their demand)`,
    );
  }
}

/**
 * Compute receipt number in format: RCT-{FY}-{SEQ:8}
 */
export function generateReceiptNo(financialYear: string, sequence: number): string {
  return `RCT-${financialYear}-${String(sequence).padStart(8, "0")}`;
}
