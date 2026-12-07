import { cache } from "../../shared/infra.js";
import { RESOURCE } from "../../topics.js";
import * as repo from "./repo.js";
import type { FileView } from "./schema.js";

import type { AclScope } from "./access.js";
import { accessFor } from "./access.js";

// DEF-34: reads are authorized per caller and are NEVER served from the shared tenant list cache (a list cached for one
// caller must not reach another, and share grants/revokes must apply at once). Filtering happens in the SQL itself.
export async function listFiles(
  acl: AclScope,
  limit: number,
  offset: number,
): Promise<{ data: FileView[]; pagination: { hasMore: boolean; pageSize: number } }> {
  const rows = await repo.listByTenant(acl, limit, offset);
  return { data: rows, pagination: { hasMore: rows.length === limit, pageSize: limit } };
}

export async function listFilesByFolder(acl: AclScope, folderId: string | null, limit: number, offset: number) {
  const rows = await repo.listByFolder(acl, folderId, limit, offset);
  return { data: rows, pagination: { hasMore: rows.length === limit, pageSize: limit } };
}

/** The file iff the caller may read it; null for missing, foreign-tenant AND unauthorised (callers answer one 404). */
export async function getFile(acl: AclScope, id: string): Promise<FileView | null> {
  const key = cache.makeKey(acl.tenantId, RESOURCE, id);
  const file = await cache.getOrLoad<FileView>(key, () => repo.getById(acl.tenantId, id));
  if (!file) return null;
  return (await accessFor(acl, file)).read ? file : null;
}

/** File plus the caller's access decision, for write/manage gates. null when the caller cannot even read it. */
export async function getFileWithAccess(acl: AclScope, id: string) {
  const file = await repo.getById(acl.tenantId, id);
  if (!file) return null;
  const access = await accessFor(acl, file);
  return access.read ? { file, access } : null;
}

export async function searchFiles(acl: AclScope, query: string, limit: number): Promise<FileView[]> {
  return repo.searchByTenant(acl, query, limit);
}
