import type { ClaimType } from "./types";

export const CLAIM_TYPE_LABEL: Record<ClaimType, string> = {
  ltc: "Leave travel (LTC)",
  medical: "Medical",
  cea: "Children's education (CEA)",
  tada: "Tour (TA/DA)",
};

export const CLAIM_TYPE_SHORT: Record<ClaimType, string> = { ltc: "LTC", medical: "Medical", cea: "CEA", tada: "TA/DA" };

export const RELATION_LABEL: Record<string, string> = { self: "Self", spouse: "Spouse", child: "Child", parent: "Parent" };
export const JOURNEY_LABEL: Record<string, string> = { hometown: "Home town", all_india: "Anywhere in India" };
