/**
 * DEF-34 per-file authorization (G-DOC-05/06). DEFAULT-DENY, evaluated on the server for every read path.
 *
 * A caller may READ a file iff, within their own tenant:
 *   1. they own it (created_by), OR
 *   2. it is classified `open` (tenant-wide), OR
 *   3. they hold an ACTIVE share record on it (document.file_shares, revoked_at IS NULL), OR
 *   4. they are document_admin/super_admin and it is not `confidential`.
 * `confidential` is owner + explicit share only (no administrator override).
 * A caller may WRITE (move/tag/delete/classify) iff they can read AND are the owner, a document administrator who can
 * read it, or hold a share with permission `edit`/`admin`. Managing shares: owner, admin who can read, or share `admin`.
 */
import { and, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import type { RequestContext } from "@civitasone/types";
import { hasAnyRole } from "@civitasone/auth";
import { scopedRead } from "../../shared/db.js";
import { files } from "./schema.js";
import { fileShares } from "../sharing/schema.js";

export const CLASSIFICATIONS = ["open", "restricted", "confidential"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export type AclScope = { tenantId: string; actorId: string; admin: boolean };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A non-uuid principal (service/anonymous) cannot own a file or hold a share (the columns are uuid). */
const isUuid = (v: string) => UUID_RE.test(v);

export function aclScope(ctx: RequestContext): AclScope {
  return { tenantId: ctx.tenantId, actorId: ctx.actorId, admin: hasAnyRole(ctx, ["document_admin", "super_admin"]) };
}

/** Query-level predicate: the rows of document.files this caller may read. Used by list/search/folder listings. */
export function readableCond(s: AclScope): SQL {
  const parts: SQL[] = [eq(files.classification, "open")];
  if (isUuid(s.actorId)) parts.push(eq(files.createdBy, s.actorId), sql`EXISTS (SELECT 1 FROM document.file_shares s
                 WHERE s.tenant_id = ${files.tenantId} AND s.file_id = ${files.id}
                   AND s.shared_with = ${s.actorId} AND s.revoked_at IS NULL)`);
  if (s.admin) parts.push(sql`${files.classification} <> 'confidential'`);
  return or(...parts) as SQL;
}

/** The caller's active share permission on a file, or null. */
export async function sharePermission(s: AclScope, fileId: string): Promise<string | null> {
  if (!isUuid(s.actorId)) return null;
  const rows = await scopedRead((tx) =>
    tx.select({ permission: fileShares.permission }).from(fileShares)
      .where(and(eq(fileShares.tenantId, s.tenantId), eq(fileShares.fileId, fileId), eq(fileShares.sharedWith, s.actorId), isNull(fileShares.revokedAt)))
      .limit(1));
  return rows[0]?.permission ?? null;
}

export type FileAcl = { id: string; tenantId: string; createdBy: string; classification: string };

export type Access = { read: boolean; write: boolean; manage: boolean };

/** Full decision for one file. Cross-tenant is denied outright. */
export async function accessFor(s: AclScope, f: FileAcl): Promise<Access> {
  if (f.tenantId !== s.tenantId) return { read: false, write: false, manage: false };
  const owner = f.createdBy === s.actorId;
  const perm = owner ? null : await sharePermission(s, f.id);
  const adminOk = s.admin && f.classification !== "confidential";
  const read = owner || f.classification === "open" || perm !== null || adminOk;
  const write = read && (owner || adminOk || perm === "edit" || perm === "admin");
  const manage = read && (owner || adminOk || perm === "admin");
  return { read, write, manage };
}
