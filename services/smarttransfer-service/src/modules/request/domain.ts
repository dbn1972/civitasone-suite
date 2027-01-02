/**
 * Transfer-request domain rules: movement-kind policy and the eligibility evaluator.
 *
 * OWNER DECISIONS (defaults below are placeholders taken from common state-government transfer practice — they
 * are configuration, NOT invented law; each is flagged in the PR report): minimum tenure per movement kind,
 * maximum deputation period, the approving-authority level per movement kind, and the appeal window.
 * Every rule is a pure function of its inputs so an eligibility verdict is replayable.
 */
import type { Eligibility, RequestDetails } from "../movement/schema.js";

export const MOVEMENT_KINDS = ["inter_district", "inter_cadre", "deputation"] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

export const RULES_VERSION = "st-eligibility-v1";

export const MOVEMENT_POLICY: Record<
  MovementKind,
  { minTenureYears: number; authority: "appointing_authority" | "cadre_controlling_authority" | "state_government" }
> = {
  // same cadre, across districts
  inter_district: { minTenureYears: 3, authority: "appointing_authority" },
  // across cadres: extra eligibility (consent, longer tenure) + a higher authority
  inter_cadre: { minTenureYears: 5, authority: "cadre_controlling_authority" },
  // to another department/organisation, for a bounded period, on foreign-service terms
  deputation: { minTenureYears: 3, authority: "state_government" },
};

export const MAX_DEPUTATION_MONTHS = 60;
export const APPEAL_WINDOW_DAYS = 30;

export function requiredAuthority(kind: MovementKind): string {
  return MOVEMENT_POLICY[kind].authority;
}

/** Whole calendar years between two instants (floor). */
export function wholeYearsBetween(from: Date, to: Date): number {
  let years = to.getUTCFullYear() - from.getUTCFullYear();
  const anniversary = new Date(Date.UTC(to.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  if (to < anniversary) years -= 1;
  return years;
}

/**
 * Evaluate eligibility. Stable reason codes (never free text):
 *   TENURE_BELOW_MINIMUM · DISCIPLINARY_HOLD · SAME_DISTRICT · CADRE_MISMATCH (inter-district, cadre must match)
 *   CADRE_NOT_DIFFERENT · CADRE_CHANGE_CONSENT_MISSING · TARGET_CADRE_MISSING (inter-cadre)
 *   DEPUTATION_ORG_MISSING · DEPUTATION_PERIOD_INVALID · DEPUTATION_LIEN_NOT_RETAINED · FOREIGN_SERVICE_TERMS_MISSING
 */
export function evaluateEligibility(
  kind: MovementKind,
  d: Pick<RequestDetails, "profile" | "target" | "terms">,
  asOf: Date,
): Eligibility {
  const reasons: string[] = [];
  const policy = MOVEMENT_POLICY[kind];
  const since = new Date(d.profile.currentPostSince);
  if (Number.isNaN(since.getTime()) || wholeYearsBetween(since, asOf) < policy.minTenureYears) {
    reasons.push("TENURE_BELOW_MINIMUM");
  }
  if (d.profile.disciplinaryHold) reasons.push("DISCIPLINARY_HOLD");

  if (kind === "inter_district") {
    if (!d.target.district || d.target.district === d.profile.district) reasons.push("SAME_DISTRICT");
    if (d.target.cadre && d.target.cadre !== d.profile.cadre) reasons.push("CADRE_MISMATCH");
  } else if (kind === "inter_cadre") {
    if (!d.target.cadre) reasons.push("TARGET_CADRE_MISSING");
    else if (d.target.cadre === d.profile.cadre) reasons.push("CADRE_NOT_DIFFERENT");
    if (d.terms?.cadreChangeConsent !== true) reasons.push("CADRE_CHANGE_CONSENT_MISSING");
  } else {
    if (!d.target.org) reasons.push("DEPUTATION_ORG_MISSING");
    const p = d.terms?.periodMonths;
    if (!Number.isInteger(p) || (p as number) < 1 || (p as number) > MAX_DEPUTATION_MONTHS) {
      reasons.push("DEPUTATION_PERIOD_INVALID");
    }
    if (d.terms?.lienRetained !== true) reasons.push("DEPUTATION_LIEN_NOT_RETAINED");
    if (!d.terms?.foreignServiceTermsRef) reasons.push("FOREIGN_SERVICE_TERMS_MISSING");
  }
  return { eligible: reasons.length === 0, reasons, asOf: asOf.toISOString(), rulesVersion: RULES_VERSION };
}
