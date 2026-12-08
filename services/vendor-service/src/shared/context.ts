import type { FastifyRequest } from "fastify";
import { resolveServiceContext, AuthContextError } from "@civitasone/auth/context";
import { requirePermission } from "@civitasone/auth/permissions";
import { hasAnyRole } from "@civitasone/auth";
import type { RequestContext } from "@civitasone/types";

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function resolveContext(req: FastifyRequest): RequestContext {
  try {
    return resolveServiceContext(req);
  } catch (err) {
    if (err instanceof AuthContextError) {
      throw new HttpError(err.status, err.code, err.message);
    }
    throw err;
  }
}

export function requireRole(ctx: RequestContext, roles: string[]): void {
  if (!hasAnyRole(ctx, roles)) {
    throw new HttpError(403, "FORBIDDEN", `requires one of: ${roles.join(", ")}`);
  }
}

export async function requirePermissionKey(ctx: RequestContext, permissionKey: string): Promise<void> {
  try {
    await requirePermission(ctx, permissionKey);
  } catch (err) {
    if (err instanceof AuthContextError) {
      throw new HttpError(err.status, err.code, err.message);
    }
    throw err;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OWNER_BYPASS_ROLES = ["vendor_admin", "super_admin"];

/**
 * DEF-21: owner scope for reads. Admin roles see every record in the tenant;
 * any other vendor-role caller is confined to records whose owner_user_id is
 * their own token user id (default-deny). Returns the owner id to filter on
 * in SQL, or undefined for an unrestricted admin read.
 */
export function ownerScope(ctx: RequestContext): string | undefined {
  // Only an admin ROLE grants the unfiltered path.
  if (hasAnyRole(ctx, OWNER_BYPASS_ROLES)) return undefined;
  // Fail closed: a non-admin with a missing/empty/non-UUID actor id must never
  // fall into the "no filter" branch (nor reach a uuid compare and 500).
  if (typeof ctx.actorId !== "string" || !UUID_RE.test(ctx.actorId)) {
    throw new HttpError(403, "FORBIDDEN", "caller has no valid owner identity");
  }
  return ctx.actorId;
}
