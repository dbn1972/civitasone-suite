import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { sendAccepted } from "@civitasone/schemas/validate";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { idParam } from "../../shared/params.js";
import { uploadFileBody, updateFileTagsBody, moveFileBody, classifyFileBody } from "./validators.js";
import * as commands from "./commands.js";
import * as queries from "./queries.js";
import { aclScope } from "./access.js";

const ROLES = ["document_user", "document_admin", "super_admin"];

const folderQuery = z.object({
  folderId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const searchBody = z.object({
  query: z.string().min(1).max(500),
  limit: z.number().int().min(1).max(200).default(50),
});

/** DEF-34: 404 when the caller cannot read the file (never confirm existence), 403 when they can read but not modify it. */
async function requireWrite(ctx: ReturnType<typeof resolveContext>, id: string): Promise<void> {
  const r = await queries.getFileWithAccess(aclScope(ctx), id);
  if (!r) throw new HttpError(404, "NOT_FOUND", "file not found");
  if (!r.access.write) throw new HttpError(403, "FORBIDDEN", "you do not have write access to this file");
}

async function requireManage(ctx: ReturnType<typeof resolveContext>, id: string): Promise<void> {
  const r = await queries.getFileWithAccess(aclScope(ctx), id);
  if (!r) throw new HttpError(404, "NOT_FOUND", "file not found");
  if (!r.access.manage) throw new HttpError(403, "FORBIDDEN", "only the owner or an administrator may manage this file");
}

export async function fileRoutes(app: FastifyInstance): Promise<void> {
  // Upload a file (metadata + optional base64 content)
  app.post("/v1/documents/files", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const body = uploadFileBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.uploadFile(ctx, body));
  });

  // List all files (or files within a folder)
  app.get("/v1/documents/files", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const q = folderQuery.parse(req.query);
    const acl = aclScope(ctx);
    const result = q.folderId
      ? await queries.listFilesByFolder(acl, q.folderId, q.limit, q.offset)
      : await queries.listFiles(acl, q.limit, q.offset);
    return reply.send(result);
  });

  // Get single file
  app.get("/v1/documents/files/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const { id } = idParam.parse(req.params);
    const file = await queries.getFile(aclScope(ctx), id);
    if (!file) throw new HttpError(404, "NOT_FOUND", "file not found");
    return reply.send(file);
  });

  // Soft-delete file
  app.delete("/v1/documents/files/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const { id } = idParam.parse(req.params);
    await requireWrite(ctx, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.deleteFile(ctx, id));
  });

  // Move file to another folder (or root)
  app.patch("/v1/documents/files/:id/move", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const { id } = idParam.parse(req.params);
    const body = moveFileBody.parse(req.body);
    await requireWrite(ctx, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.moveFile(ctx, id, body.folderId));
  });

  // Update tags
  app.patch("/v1/documents/files/:id/tags", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const { id } = idParam.parse(req.params);
    const body = updateFileTagsBody.parse(req.body);
    await requireWrite(ctx, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.tagFile(ctx, id, body.tags));
  });

  // Change classification (owner / document admin who can read / share-admin only)
  app.patch("/v1/documents/files/:id/classification", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const { id } = idParam.parse(req.params);
    const body = classifyFileBody.parse(req.body);
    await requireManage(ctx, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.classifyFile(ctx, id, body.classification));
  });

  // Full-text search
  app.post("/v1/documents/search", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const body = searchBody.parse(req.body);
    const results = await queries.searchFiles(aclScope(ctx), body.query, body.limit);
    return reply.send({ data: results });
  });

  // Shared envelope: ZodError->400, HttpError, malformed JSON->400 MALFORMED_BODY, Fastify 4xx passthrough (a local
  // copy missed JSON parse errors and answered 500).
  registerSchemaErrorHandler(app, HttpError);
}
