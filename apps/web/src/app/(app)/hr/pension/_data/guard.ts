/**
 * Maker-checker + self-interest UX hint shared by every decide path in this lane (leave-policy versions, DPC
 * promotion orders, pension sanction, pension revisions, family-pension awards).
 *
 * The services stay the authority (403 MAKER_CHECKER / SELF_INTEREST before any write); this only disables the
 * button and says why, so an officer is not offered an action that can only fail.
 */
export interface DecideGateInput {
  /** The signed-in officer's id (JWT sub), or null when unknown. */
  currentUserId: string | null;
  /** The role-holder check: does the session hold a deciding role? */
  canDecide: boolean;
  /** Who proposed / opened the record (maker). null = unknown (baselines, legacy rows). */
  proposerIds?: ReadonlyArray<string | null | undefined>;
  /** The login linked to the employee the decision is ABOUT, when the API exposes it. */
  subjectUserId?: string | null;
}

/** Returns the plain-language reason the decision is unavailable, or null when the viewer may decide. */
export function decideBlockReason(i: DecideGateInput): string | null {
  if (!i.canDecide) return "Your role cannot decide this. Ask an HR administrator.";
  const me = i.currentUserId;
  if (me && (i.proposerIds ?? []).some((p) => p && p === me)) {
    return "You proposed this, so a different officer has to decide it.";
  }
  if (me && i.subjectUserId && i.subjectUserId === me) {
    return "This decision is about your own record, so another officer has to take it.";
  }
  return null;
}

export const hasAnyRole = (held: readonly string[], allowed: readonly string[]): boolean => held.some((r) => allowed.includes(r));
