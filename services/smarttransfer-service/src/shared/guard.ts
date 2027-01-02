import type { FastifyRequest } from "fastify";
import type { RequestContext } from "@civitasone/types";
import { hasAnyRole } from "@civitasone/auth";
import { resolveContext, requireRole, HttpError } from "./context.js";
import { requireSmartTransferEntitlement } from "./entitlement.js";

/**
 * Every SmartTransfer route is STAFF-ONLY (`citizen` is deliberately absent, house rule 9). The two approver
 * roles are read/act roles for the maker-checker chain; the level each ORDER needs is enforced separately
 * (AUTHORITY_ROLES) on the approve/reject routes.
 */
export const ST_ROLES = [
  "smarttransfer_user",
  "smarttransfer_admin",
  "smarttransfer_approver",
  "smarttransfer_head",
  "dept_head",
  "officer",
  "super_admin",
];

/**
 * Approving-authority ladder (OWNER DECISION — default mapping, see the PR report). A higher rung may act for
 * a lower one; a lower rung may NOT act for a higher one (e.g. an appointing authority cannot approve an
 * inter-cadre order).
 */
export const AUTHORITY_ROLES: Record<string, string[]> = {
  appointing_authority: ["smarttransfer_approver", "dept_head", "smarttransfer_head", "super_admin"],
  cadre_controlling_authority: ["dept_head", "smarttransfer_head", "super_admin"],
  state_government: ["smarttransfer_head", "super_admin"],
};

/**
 * The rung STRICTLY ABOVE each approving authority: the only callers who may decide an appeal against an order approved
 * at that level (a lower authority must never be able to nullify a higher one's order). state_government is the top rung,
 * so an appeal against a deputation order can only be decided by super_admin (OWNER DECISION: a higher appellate body).
 */
export const APPEAL_ABOVE: Record<string, string[]> = {
  appointing_authority: AUTHORITY_ROLES.cadre_controlling_authority as string[],
  cadre_controlling_authority: AUTHORITY_ROLES.state_government as string[],
  state_government: ["super_admin"],
};

/** requireRole + entitlement re-check (fails CLOSED); returns the server-derived context. */
export async function guard(req: FastifyRequest, roles: string[] = ST_ROLES): Promise<RequestContext> {
  const ctx = resolveContext(req);
  requireRole(ctx, roles);
  await requireSmartTransferEntitlement(ctx);
  return ctx;
}

/** 403 unless the caller holds a role of the authority level the order requires. */
export function requireAuthority(ctx: RequestContext, level: string | null | undefined): void {
  const roles = AUTHORITY_ROLES[level ?? "appointing_authority"];
  if (!roles || !hasAnyRole(ctx, roles)) {
    throw new HttpError(403, "INSUFFICIENT_AUTHORITY", `this movement requires ${level ?? "appointing_authority"}`);
  }
}

/** 403 unless the caller holds a role strictly above the authority level that approved the order (appeal decisions). */
export function requireAuthorityAbove(ctx: RequestContext, level: string | null | undefined): void {
  const roles = APPEAL_ABOVE[level ?? "appointing_authority"];
  if (!roles || !hasAnyRole(ctx, roles)) {
    throw new HttpError(403, "INSUFFICIENT_AUTHORITY", `deciding an appeal needs an authority above ${level ?? "appointing_authority"}`);
  }
}
