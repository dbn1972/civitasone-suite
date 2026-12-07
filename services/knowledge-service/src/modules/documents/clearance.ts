import type { RequestContext } from "@civitasone/types";
import { hasAnyRole } from "@civitasone/auth";
import { DOCUMENT_ACCESS_LEVELS } from "./validators.js";

/**
 * Roles cleared to see every document access level (incl. restricted and
 * confidential). Everyone else with a knowledge role is cleared for the
 * "public" and "internal" levels only.
 */
export const CLEARANCE_ALL_ROLES = ["knowledge_admin", "super_admin"] as const;

/** Access levels visible to ordinary knowledge users. */
export const STANDARD_ACCESS_LEVELS = ["public", "internal"] as const;

/**
 * Access levels the caller is cleared to read, or `null` when the caller is
 * cleared for all levels (no filter needed). The filter is applied in the
 * query itself, so an uncleared document is absent from the response body,
 * not merely hidden by the UI.
 */
export function clearedAccessLevels(ctx: RequestContext): readonly string[] | null {
  return hasAnyRole(ctx, [...CLEARANCE_ALL_ROLES]) ? null : STANDARD_ACCESS_LEVELS;
}

/**
 * DEF-34: a limited caller's read scope = the access levels they are cleared for PLUS what the document ACL gives
 * them: documents they own (created_by) and documents with an active (unexpired) share record naming them. `null` =
 * cleared for everything (knowledge_admin / super_admin). Always tenant-scoped by the query, never cross-tenant.
 */
export type ClearanceScope = { readonly levels: readonly string[]; readonly actorId: string | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function clearedScope(ctx: RequestContext): ClearanceScope | null {
  const levels = clearedAccessLevels(ctx);
  // A non-uuid actor (service/anonymous principal) owns nothing and holds no share: level-only scope.
  return levels === null ? null : { levels, actorId: UUID_RE.test(ctx.actorId) ? ctx.actorId : null };
}

/** Stable cache-key segment for a clearance scope. */
export function clearanceScope(levels: readonly string[] | null): string {
  return levels === null ? "all" : [...levels].sort().join("+");
}

/** True when the caller may create a document at `level` (cannot create what they could not read back). */
export function canSetAccessLevel(ctx: RequestContext, level: string): boolean {
  const levels = clearedAccessLevels(ctx);
  return levels === null || levels.includes(level);
}

export { DOCUMENT_ACCESS_LEVELS };
