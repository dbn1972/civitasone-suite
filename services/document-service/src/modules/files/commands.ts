import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { HttpError } from "../../shared/context.js";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS, RESOURCE } from "../../topics.js";
import type { UploadFileBody } from "./validators.js";
import type { FileView } from "./schema.js";

export type Accepted = { id: string; status: string; correlationId: string };

export async function uploadFile(ctx: RequestContext, body: UploadFileBody): Promise<Accepted> {
  // A client-supplied key may only reference an object this caller uploaded themselves via the presign flow.
  if (body.storageKey !== undefined) {
    const own = `uploads/${ctx.tenantId}/document/${ctx.actorId}/`;
    if (!body.storageKey.startsWith(own) || body.storageKey.includes("..")) {
      throw new HttpError(400, "INVALID_STORAGE_KEY", "storageKey does not reference an upload made by this user");
    }
  }
  const id = randomUUID();
  const projected: FileView = {
    id,
    tenantId:   ctx.tenantId,
    folderId:   body.folderId ?? null,
    name:       body.name,
    mimeType:   body.mimeType ?? null,
    sizeBytes:  body.sizeBytes ?? null,
    storageKey: body.storageKey ?? null,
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
