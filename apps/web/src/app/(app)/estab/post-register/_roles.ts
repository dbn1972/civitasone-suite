/**
 * Post-register permissions (lane-local; mirrors services/estab-service/src/modules/posts/routes.ts).
 * The service stays the authority - these only decide what the UI offers.
 */
export const POST_REGISTER_WRITE_ROLES = ["estab_officer", "estab_admin", "super_admin"] as const;
export const POST_REGISTER_READ_ROLES = [...POST_REGISTER_WRITE_ROLES, "audit_officer", "finance_officer"] as const;

export function canWritePostRegister(sessionRoles: readonly string[]): boolean {
  return POST_REGISTER_WRITE_ROLES.some((r) => sessionRoles.includes(r));
}

export function canReadPostRegister(sessionRoles: readonly string[]): boolean {
  return POST_REGISTER_READ_ROLES.some((r) => sessionRoles.includes(r));
}

/** Maker-checker hint: a proposal may be decided by a write-role officer who is NOT its proposer. */
export function canDecideProposal(
  canWrite: boolean,
  currentUserId: string | null,
  proposal: { status: string; proposedBy: string },
): boolean {
  return canWrite && proposal.status === "pending" && currentUserId !== proposal.proposedBy;
}
