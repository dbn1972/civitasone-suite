import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { HttpError } from "../../shared/context.js";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS, RESOURCE } from "../../topics.js";
import type { UploadFileBody } from "./validators.js";
import type { FileView } from "./schema.js";
import { getFilePorts, contentKey } from "./ports.js";

export type Accepted = { id: string; status: string; correlationId: string };

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** DEF-47: the scan gate. Nothing is stored or made downloadable unless the scanner positively says clean (fail closed). */
async function assertClean(bytes: Buffer, name: string): Promise<boolean> {
  const verdict = await getFilePorts().scanner.scan(bytes, name);
  if (verdict === "infected") return false;
  if (verdict !== "clean") throw new HttpError(503, "SCAN_UNAVAILABLE", "malware scan could not be completed; upload refused, retry later");
  return true;
}

export async function uploadFile(ctx: RequestContext, body: UploadFileBody): Promise<Accepted> {
  // A client-supplied key may only reference an object this caller uploaded themselves via the presign flow.
  if (body.storageKey !== undefined) {
    const own = `uploads/${ctx.tenantId}/document/${ctx.actorId}/`;
    if (!body.storageKey.startsWith(own) || body.storageKey.includes("..")) {
      throw new HttpError(400, "INVALID_STORAGE_KEY", "storageKey does not reference an upload made by this user");
    }
  }
  const id = randomUUID();
  const { store } = getFilePorts();
  let storageKey: string | null = body.storageKey ?? null;
  let sizeBytes: number | null = body.sizeBytes ?? null;

  if (body.content !== undefined) {
    // DEF-64: persist the bytes under a SERVER-generated key (any client storageKey is ignored, as in DEF-46).
    const b64 = body.content.replace(/\s+/g, "");
    if (b64.length === 0 || b64.length % 4 !== 0 || !B64_RE.test(b64)) throw new HttpError(400, "INVALID_CONTENT", "content must be non-empty base64");
    const bytes = Buffer.from(b64, "base64");
    if (!(await assertClean(bytes, body.name))) throw new HttpError(422, "MALWARE_DETECTED", "upload rejected: malware detected");
    storageKey = contentKey(ctx.tenantId, id);
    try { await store.put(storageKey, bytes, body.mimeType ?? "application/octet-stream"); }
    catch { throw new HttpError(503, "STORAGE_UNAVAILABLE", "could not persist file content; retry later"); }
    sizeBytes = bytes.length;
  } else if (storageKey !== null) {
    // Presign flow: the bytes were PUT straight to the store, so they are fetched and scanned before the record exists.
    let bytes: Buffer;
    try { bytes = await store.get(storageKey); }
    catch { throw new HttpError(400, "UPLOAD_NOT_FOUND", "no uploaded object exists at storageKey"); }
    if (!(await assertClean(bytes, body.name))) {
      await store.del(storageKey).catch(() => undefined);
      throw new HttpError(422, "MALWARE_DETECTED", "upload rejected: malware detected");
    }
    sizeBytes = bytes.length;
  }

  const projected: FileView = {
    id,
    tenantId:   ctx.tenantId,
    folderId:   body.folderId ?? null,
    name:       body.name,
    mimeType:   body.mimeType ?? null,
    sizeBytes,
    storageKey,
    tags:       body.tags,
    status:     "active",
    version:    1,
    createdBy:  ctx.actorId,
    classification: body.classification,
    createdAt:  new Date(),
    updatedAt:  new Date(),
  };
  await cache.put(cache.makeKey(ctx.tenantId, RESOURCE, id), projected);
  await queue.publish(COMMANDS.fileUpload, {
    messageId: id,
    type: COMMANDS.fileUpload,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: projected,
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function deleteFile(ctx: RequestContext, fileId: string): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.fileDelete, {
    messageId: id,
    type: COMMANDS.fileDelete,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { fileId },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function moveFile(ctx: RequestContext, fileId: string, folderId: string | null): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.fileMove, {
    messageId: id,
    type: COMMANDS.fileMove,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { fileId, folderId },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function tagFile(ctx: RequestContext, fileId: string, tags: string[]): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.fileTag, {
    messageId: id,
    type: COMMANDS.fileTag,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { fileId, tags },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function classifyFile(ctx: RequestContext, fileId: string, classification: string): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.fileClassify, {
    messageId: id,
    type: COMMANDS.fileClassify,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { fileId, classification },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}
