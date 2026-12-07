export const DISBURSEMENT_STATUSES = ["initiated", "processing", "completed", "failed", "reversed"] as const;
export type DisbursementStatus = (typeof DISBURSEMENT_STATUSES)[number];

export function canComplete(status: string): boolean {
  return status === "initiated" || status === "processing";
}

export function canFail(status: string): boolean {
  return status === "initiated" || status === "processing";
}

export function canReconcile(status: string): boolean {
  return status === "completed";
}

/** DEF-08: only a payout that actually completed can be reversed (once). */
export function canReverse(status: string): boolean {
  return status === "completed";
}
