export const COMMITTEE_TYPES = ["town_vending_committee", "zone_committee"] as const;
export type CommitteeType = (typeof COMMITTEE_TYPES)[number];

export const REVIEW_STATUSES = ["pending", "reviewed", "deferred"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const RECOMMENDATIONS = ["approve", "reject", "defer", "allocate_zone"] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];

export function canAllocateZone(recommendation: string): boolean {
  return recommendation === "approve" || recommendation === "allocate_zone";
}

/**
 * DEF-57: the Town Vending Committee's decision is BINDING on licensing. The
 * decisive review for a registration is its latest town_vending_committee
 * review; a licence may be issued / renewed only when that review is completed
 * and its recommendation approves.
 */
export const BINDING_COMMITTEE_TYPE: CommitteeType = "town_vending_committee";

export type CommitteeDecision = "none" | "pending" | "approved" | "rejected" | "deferred";

export function committeeDecisionOf(
  reviews: ReadonlyArray<{ committeeType: string; status: string; recommendation: string | null; createdAt: Date }>,
): CommitteeDecision {
  const tvc = reviews
    .filter((r) => r.committeeType === BINDING_COMMITTEE_TYPE)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (!tvc) return "none";
  if (tvc.status !== "reviewed") return tvc.status === "deferred" ? "deferred" : "pending";
  if (canAllocateZone(tvc.recommendation ?? "")) return "approved";
  if (tvc.recommendation === "reject") return "rejected";
  return "deferred";
}
