/**
 * SmartTransfer role model. Mirrors services/smarttransfer-service/src/shared/guard.ts
 * (ST_ROLES, AUTHORITY_ROLES, APPEAL_ABOVE). These lists only drive what the UI OFFERS;
 * the service re-checks every write and is the authority.
 */
export const ST_ROLES: readonly string[] = [
  "smarttransfer_user",
  "smarttransfer_admin",
  "smarttransfer_approver",
  "smarttransfer_head",
  "dept_head",
  "officer",
  "super_admin",
];

/** Approving-authority ladder: which roles may approve/reject/publish/cancel an order needing each level. */
export const AUTHORITY_ROLES: Record<string, readonly string[]> = {
  appointing_authority: ["smarttransfer_approver", "dept_head", "smarttransfer_head", "super_admin"],
  cadre_controlling_authority: ["dept_head", "smarttransfer_head", "super_admin"],
  state_government: ["smarttransfer_head", "super_admin"],
};

/** The rung strictly above each authority: the only roles that may decide an appeal against such an order. */
export const APPEAL_ABOVE: Record<string, readonly string[]> = {
  appointing_authority: AUTHORITY_ROLES.cadre_controlling_authority ?? [],
  cadre_controlling_authority: AUTHORITY_ROLES.state_government ?? [],
  state_government: ["super_admin"],
};

export const AUTHORITY_LABEL: Record<string, string> = {
  appointing_authority: "Appointing authority",
  cadre_controlling_authority: "Cadre controlling authority",
  state_government: "State government",
};

export function hasAnyRole(roles: readonly string[], allowed: readonly string[]): boolean {
  return allowed.some((r) => roles.includes(r));
}

/** Display-only: may these roles act on an order that needs `level`? */
export function canActOnOrder(roles: readonly string[], level: string | null | undefined): boolean {
  return hasAnyRole(roles, AUTHORITY_ROLES[level ?? "appointing_authority"] ?? []);
}

/** Display-only: may these roles decide an appeal against an order approved at `level`? */
export function canDecideAppeal(roles: readonly string[], level: string | null | undefined): boolean {
  return hasAnyRole(roles, APPEAL_ABOVE[level ?? "appointing_authority"] ?? []);
}
