export class DomainError extends Error {
  constructor(public code: string, message: string) {
    super(`[${code}] ${message}`);
    this.name = "DomainError";
  }
}

export function assertPhysicalPctValid(pct: number): void {
  if (pct < 0 || pct > 100) {
    throw new DomainError("INVALID_PHYSICAL_PCT", `physical progress % must be 0–100, got ${pct}`);
  }
}

export function assertDprDateUnique(existing: boolean, dprDate: string): void {
  if (existing) {
    throw new DomainError("DPR_DATE_DUPLICATE", `DPR already submitted for date ${dprDate} — immutable once submitted`);
  }
}

/**
 * DEF-56: the legal DPR review transitions (matches progress.project_dprs's
 * status CHECK and the consumer's machine): review submitted->under_review,
 * approve under_review->approved, return under_review->revision. Used by the
 * command to refuse an illegal transition synchronously (409) instead of the
 * consumer silently dropping it after a 202.
 */
export const DPR_TRANSITIONS: Record<"review" | "approve" | "return", { from: string; to: string }> = {
  review:  { from: "submitted",    to: "under_review" },
  approve: { from: "under_review", to: "approved" },
  return:  { from: "under_review", to: "revision" },
};
