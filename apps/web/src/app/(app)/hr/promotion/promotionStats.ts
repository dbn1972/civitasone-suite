/**
 * Stat-card buckets for /hr/promotion. Every status lands in exactly ONE bucket, so the cards always sum to Total
 * (the old derivation counted signed/completed under both "Approved/Signed" and "Signed & Issued", and
 * pending_approval under "Initiated" while it is really mid-approval).
 * Flow (promotion-eoffice-consumer.ts): pending -> pending_approval -> pending_effective -> completed | cancelled;
 * dept_approved / hr_approved / finance_approved / approved / signed are legacy pre-eOffice statuses.
 */
export type PromotionStats = { initiated: number; inApproval: number; approved: number; signedIssued: number; cancelled: number; other: number };

const BUCKETS: Record<Exclude<keyof PromotionStats, "other">, readonly string[]> = {
  initiated: ["pending"],
  inApproval: ["pending_approval", "dept_approved", "hr_approved", "pending_effective"],
  approved: ["approved", "finance_approved"],
  signedIssued: ["signed", "completed"],
  cancelled: ["cancelled"],
};

export function promotionStats(rows: ReadonlyArray<{ status: string }>): PromotionStats {
  const out: PromotionStats = { initiated: 0, inApproval: 0, approved: 0, signedIssued: 0, cancelled: 0, other: 0 };
  for (const r of rows) {
    const key = (Object.keys(BUCKETS) as Array<keyof typeof BUCKETS>).find((k) => BUCKETS[k].includes(r.status));
    out[key ?? "other"] += 1;
  }
  return out;
}
