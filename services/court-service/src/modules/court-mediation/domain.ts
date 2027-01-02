/**
 * court-mediation pure domain (§29 Mediation & Settlement, §40 privacy, §41 audit).
 *
 * Deterministic, I/O-free, LLM-free. Holds:
 *   - the lifecycle state machine,
 *   - the controlled vocabularies,
 *   - the CONFIDENTIALITY decision (`decideNotesAccess`) — the single place that answers
 *     "may this principal read this mediation's notes?". The route layer calls it; tests pin it.
 *
 * Mediation privilege: mediation notes are confidential to the mediation process. The adjudicating
 * bench (judge) and the general court read roles (registrar, court_clerk, court_admin, super_admin)
 * are NEVER note readers. Only the assigned mediator (all notes) and a consenting party's own
 * principal (only notes the mediator shared) may read.
 */

export const REFERRAL_MODES = ["court_referred", "party_request", "pre_litigation", "lok_adalat"] as const;
export type ReferralMode = typeof REFERRAL_MODES[number];

export const MEDIATION_STATUSES = [
  "referred", "mediator_assigned", "in_session", "settled", "failed", "returned_to_court", "compromise_referred",
] as const;
export type MediationStatus = typeof MEDIATION_STATUSES[number];

export const MEDIATOR_REF_TYPES = ["court_officer", "external_mediator"] as const;
export const CONSENT_DECISIONS = ["consented", "declined"] as const;
export const SESSION_MODES = ["physical", "virtual"] as const;
export const SESSION_STATUSES = ["scheduled", "held", "cancelled", "no_show"] as const;
export const SESSION_OUTCOMES = ["continued", "adjourned", "settled", "impasse"] as const;
/** Failure is recorded as a CODE only — the bench may read the outcome, so it carries no mediation content. */
export const FAILURE_REASON_CODES = ["party_declined", "non_appearance", "no_consensus", "mediator_recused", "other"] as const;
export const NOTE_VISIBILITIES = ["mediator_only", "shared_with_parties"] as const;
export type NoteVisibility = typeof NOTE_VISIBILITIES[number];

const TRANSITIONS: Record<MediationStatus, readonly MediationStatus[]> = {
  referred:            ["mediator_assigned", "failed"],
  mediator_assigned:   ["in_session", "failed"],
  in_session:          ["settled", "failed"],
  settled:             ["compromise_referred", "returned_to_court"],
  failed:              ["returned_to_court"],
  returned_to_court:   [],
  compromise_referred: [],
};

export function isOpen(status: string): boolean {
  return status === "referred" || status === "mediator_assigned" || status === "in_session";
}

export function assertTransition(from: string, to: MediationStatus): void {
  const allowed = TRANSITIONS[from as MediationStatus];
  if (!allowed || !allowed.includes(to)) {
    throw new Error(`MEDIATION_INVALID_TRANSITION: cannot move a mediation from '${from}' to '${to}'`);
  }
}

/**
 * Sessions may be recorded once a mediator is assigned and the parties have not refused:
 * at least one party consented and none declined. (Full party-set modelling is deferred; parties are by id.)
 */
export function consentAllowsSessions(decisions: readonly string[]): { ok: boolean; reason?: string } {
  if (decisions.includes("declined")) return { ok: false, reason: "a party has declined mediation" };
  if (!decisions.includes("consented")) return { ok: false, reason: "no party consent has been recorded" };
  return { ok: true };
}

// ─── Money (BigInt paise) ────────────────────────────────────────────────────────

/** Parse a paise amount from a digit string/number into a non-negative BigInt. */
export function parsePaise(v: string | number): bigint {
  const s = typeof v === "number" ? (Number.isSafeInteger(v) ? String(v) : "") : v.trim();
  if (!/^\d{1,18}$/.test(s)) throw new Error("MEDIATION_INVALID: amount must be a non-negative whole number of paise");
  return BigInt(s);
}

// ─── Confidentiality (mediation privilege) ───────────────────────────────────────

/** Roles that can NEVER read mediation notes, even if combined with another role. */
export const NOTE_DENIED_ROLES = ["judge"] as const;
/** The route-level allow-list for notes. Anything else (registrar, court_clerk, court_admin, super_admin) is refused. */
export const NOTE_READ_ROLES = ["mediator", "advocate", "litigant"] as const;
export const NOTE_WRITE_ROLES = ["mediator"] as const;

export type NotesAccess =
  | { allowed: true; scope: "all" | "shared_only" }
  | { allowed: false; reason: "bench_denied" | "role_not_permitted" | "not_assigned_mediator" | "not_a_party_to_mediation" };

/**
 * The confidentiality decision. Order matters — an explicit deny beats every allow:
 *   1. any adjudicating-bench role (judge) → DENIED, even if the principal ALSO holds `mediator`
 *      (a judge-mediator conflict must never open the notes);
 *   2. `mediator` role + actor IS the assigned mediator of THIS mediation → all notes;
 *   3. `advocate`/`litigant` whose actor id is a consenting/declining party principal recorded
 *      on THIS mediation → only notes the mediator marked `shared_with_parties`;
 *   4. everything else → DENIED (registrar / court_clerk / court_admin / super_admin included).
 */
export function decideNotesAccess(
  principal: { actorId: string; roles: readonly string[] },
  mediation: { mediatorActorId: string | null },
  partyActorIds: readonly string[],
): NotesAccess {
  if (principal.roles.some((r) => (NOTE_DENIED_ROLES as readonly string[]).includes(r))) {
    return { allowed: false, reason: "bench_denied" };
  }
  if (principal.roles.includes("mediator")) {
    return mediation.mediatorActorId !== null && mediation.mediatorActorId === principal.actorId
      ? { allowed: true, scope: "all" }
      : { allowed: false, reason: "not_assigned_mediator" };
  }
  if (principal.roles.some((r) => r === "advocate" || r === "litigant")) {
    return partyActorIds.includes(principal.actorId)
      ? { allowed: true, scope: "shared_only" }
      : { allowed: false, reason: "not_a_party_to_mediation" };
  }
  return { allowed: false, reason: "role_not_permitted" };
}

/** Only the assigned mediator writes notes; a judge-mediator is refused as above. */
export function canWriteNotes(principal: { actorId: string; roles: readonly string[] }, mediation: { mediatorActorId: string | null }): boolean {
  if (principal.roles.some((r) => (NOTE_DENIED_ROLES as readonly string[]).includes(r))) return false;
  return principal.roles.includes("mediator") && mediation.mediatorActorId !== null && mediation.mediatorActorId === principal.actorId;
}
