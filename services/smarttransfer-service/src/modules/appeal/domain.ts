/**
 * Appeal rules. OUTCOME SEMANTICS (OWNER DECISION — the spec lists `upheld | modified | rejected`):
 *   upheld   = the ORIGINAL order is upheld (stands as issued)
 *   modified = the order is varied — the original is SUPERSEDED and a RE-ORDER to the modified post is drafted and must
 *              pass maker-checker again (maker = the appeal authority; approver must differ)
 *   rejected = the appeal is dismissed (inadmissible / without merit); the order stands.
 */
import { APPEAL_WINDOW_DAYS } from "../request/domain.js";

export const APPEAL_OUTCOMES = ["upheld", "modified", "rejected"] as const;
export type AppealOutcome = (typeof APPEAL_OUTCOMES)[number];

export function withinAppealWindow(issuedAt: Date | null, now: Date): boolean {
  if (!issuedAt) return false;
  return now.getTime() - issuedAt.getTime() <= APPEAL_WINDOW_DAYS * 86_400_000;
}

/** Appeal-authority SoD: the deciding authority must not be the order's maker/approver nor the appellant. */
export function appealSodViolation(
  decider: string,
  o: { makerId: string | null; approvedBy: string | null; employeeId: string },
): "MAKER" | "APPROVER" | "EMPLOYEE" | null {
  if (decider === o.employeeId) return "EMPLOYEE";
  if (o.makerId && decider === o.makerId) return "MAKER";
  if (o.approvedBy && decider === o.approvedBy) return "APPROVER";
  return null;
}
