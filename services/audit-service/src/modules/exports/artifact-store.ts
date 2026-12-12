import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getObject, putObject } from "@civitasone/storage";

/**
 * DEF-44: durable storage for audit export artifacts. Exports are regulator
 * deliverables and must never live in world-writable temp space.
 *
 *   - Default backend: object storage (S3 via @civitasone/storage), key
 *     `audit-exports/<tenantId>/<name>`.
 *   - Optional filesystem backend: set EXPORT_DIR to a durable volume. A path under
 *     /tmp, /var/tmp or os.tmpdir() is REFUSED.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.(json|csv|sig\.json)$/;
const FORBIDDEN_ROOTS = ["/tmp", "/var/tmp", "/private/tmp", "/private/var/tmp"];

function isUnder(p: string, root: string): boolean {
  const r = path.resolve(root);
  return p === r || p.startsWith(r + path.sep);
}

/** Resolved, validated filesystem export root, or null when the S3 backend is used. Throws for temp dirs. */
export function exportFsRoot(): string | null {
  const dir = process.env.EXPORT_DIR;
  if (!dir) return null;
  const base = path.resolve(dir);
  const bad = [...FORBIDDEN_ROOTS, os.tmpdir()].some((root) => isUnder(base, root));
  if (bad) throw new Error(`EXPORT_DIR must be durable storage, not a temp directory (got ${base})`);
  return base;
}

/** Filesystem path for an artifact (fs backend only); null when the inputs are not valid or no fs root. */
export function exportArtifactPath(tenantId: string, exportId: string, format: string): string | null {
  const base = exportFsRoot();
  if (!base) return null;
  return artifactFsPath(base, tenantId, `${exportId}.${format}`);
}

function artifactFsPath(base: string, tenantId: string, name: string): string | null {
  if (!UUID_RE.test(tenantId) || !NAME_RE.test(name)) return null;
  const file = path.resolve(base, tenantId, name);
  return file.startsWith(base + path.sep) ? file : null;
}

export function exportObjectKey(tenantId: string, name: string): string | null {
  if (!UUID_RE.test(tenantId) || !NAME_RE.test(name)) return null;
  return `audit-exports/${tenantId}/${name}`;
}

const contentType = (name: string) => (name.endsWith(".csv") ? "text/csv" : "application/json");

export async function putArtifact(tenantId: string, name: string, content: string): Promise<void> {
  const base = exportFsRoot();
  if (base) {
    const file = artifactFsPath(base, tenantId, name);
    if (!file) throw new Error("invalid export artifact name");
    // H2: artifacts may carry PII — service user only (dir 0700, file 0600).
    const dir = path.dirname(file);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700);
    await writeFile(file, content, { encoding: "utf8", mode: 0o600 });
    await chmod(file, 0o600);
    return;
  }
  const key = exportObjectKey(tenantId, name);
  if (!key) throw new Error("invalid export artifact name");
  await putObject(key, content, contentType(name));
}

/** Read an artifact, or null when it does not exist / cannot be read. */
export async function getArtifact(tenantId: string, name: string): Promise<Buffer | null> {
  const base = exportFsRoot();
  if (base) {
    const file = artifactFsPath(base, tenantId, name);
    return file ? readFile(file).catch(() => null) : null;
  }
  const key = exportObjectKey(tenantId, name);
  return key ? getObject(key).catch(() => null) : null;
}
