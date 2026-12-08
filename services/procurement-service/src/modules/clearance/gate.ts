/**
 * DEF-32: legal clearance gate for high-value purchase orders.
 *
 * A PO whose total is at or above LEGAL_CLEARANCE_THRESHOLD_MINOR (default Rs 1 crore, in paise) may only be approved
 * when it cites a legal-service contract review (po.legal_review_id) that legal-service has cleared for AT LEAST the PO total
 * (legal.contract_review.cleared, recorded by clearance/consumer.ts). Applies only to a tenant that has the Legal module:
 * without it no clearance can ever arrive. An unknown module set counts as "has Legal" (fail towards enforcing the gate).
 */
import { tenantHasModule } from "../../shared/tenant-modules.js";
import { clearedValueTx } from "./consumer.js";

export const DEFAULT_LEGAL_CLEARANCE_THRESHOLD_MINOR = 1_000_000_000n;

export function legalClearanceThresholdMinor(): bigint {
  const raw = process.env.LEGAL_CLEARANCE_THRESHOLD_MINOR;
  if (raw && /^\d+$/.test(raw)) return BigInt(raw);
  return DEFAULT_LEGAL_CLEARANCE_THRESHOLD_MINOR;
}

export type LegalGate = { ok: true } | { ok: false; code: "LEGAL_CLEARANCE_REQUIRED"; reason: string };

/** Pure decision, given whether the tenant has Legal and the clearance (if any) found for the PO's review. */
export function decideLegalGate(input: { totalMinor: bigint; tenantHasLegal: boolean; legalReviewId: string | null; clearedValueMinor: bigint | null }): LegalGate {
  if (!input.tenantHasLegal || input.totalMinor < legalClearanceThresholdMinor()) return { ok: true };
  if (!input.legalReviewId) {
    return { ok: false, code: "LEGAL_CLEARANCE_REQUIRED", reason: "a high-value purchase order needs a legal contract review: cite it on the purchase order and have legal clear it before approval" };
  }
  if (input.clearedValueMinor === null) {
    return { ok: false, code: "LEGAL_CLEARANCE_REQUIRED", reason: "the legal contract review cited on this high-value purchase order has not been cleared by legal yet" };
  }
  // Value coverage: a review cleared for a small matter cannot clear a larger purchase order.
  if (input.clearedValueMinor < input.totalMinor) {
    return { ok: false, code: "LEGAL_CLEARANCE_REQUIRED", reason: "the legal contract review cited on this purchase order was cleared for a lower value than the order: have legal clear it for the full value" };
  }
  return { ok: true };
}

/**
 * Resolve the gate for a PO inside the approval transaction (reads the durable clearance table through `tx`).
 * `tenantHasLegal` is asked BEFORE the transaction opens (it may call admin-service): see hasLegalModule().
 */
export async function evaluateLegalGateTx(tx: Parameters<typeof clearedValueTx>[0], tenantId: string, tenantHasLegal: boolean, po: { totalMinor: bigint | string | number; legalReviewId?: string | null }): Promise<LegalGate> {
  const totalMinor = BigInt(po.totalMinor);
  const reviewId = po.legalReviewId ?? null;
  const clearedValueMinor = tenantHasLegal && totalMinor >= legalClearanceThresholdMinor() && reviewId ? await clearedValueTx(tx, tenantId, reviewId) : null;
  return decideLegalGate({ totalMinor, tenantHasLegal, legalReviewId: reviewId, clearedValueMinor });
}

export const hasLegalModule = (tenantId: string): Promise<boolean> => tenantHasModule(tenantId, "legal");
