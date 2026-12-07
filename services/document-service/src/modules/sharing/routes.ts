import type { FastifyInstance } from "fastify";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { sendAccepted } from "@civitasone/schemas/validate";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { idParam, fileIdParam } from "../../shared/params.js";
import { createShareBody } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as fileQueries from "../files/queries.js";
import { aclScope } from "../files/access.js";

const ROLES = ["document_user", "document_admin", "super_admin"];

/**
 * DEF-34: sharing IS access control, so managing a file's shares is owner / document-admin (who can read it) / share-admin
 * only. A file the caller cannot read is a 404 (existence is not confirmed); readable but not manageable is a 403.
 */
async function requireManage(ctx: ReturnType<typeof resolveContext>, fileId: string): Promise<void> {
  const r = await fileQueries.getFileWithAccess(aclScope(ctx), fileId);
  if (!r) throw new HttpError(404, "NOT_FOUND", "file not found");
  if (!r.access.manage) throw new HttpError(403, "FORBIDDEN", "only the owner or an administrator may manage this file's shares");
}

export async function sharingRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/documents/files/:fileId/shares", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const { fileId } = fileIdParam.parse(req.params);
    await requireManage(ctx, fileId);
    const data = await repo.listByFile(ctx.tenantId, fileId);
    return reply.send({ data });
  });

  app.get("/v1/documents/shared-with-me", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const data = await repo.listSharedWithUser(ctx.tenantId, ctx.actorId);
    return reply.send({ data });
  });

  app.post("/v1/documents/shares", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const body = createShareBody.parse(req.body);
    await requireManage(ctx, body.fileId);
    return sendAccepted(reply, acceptedResponseSchema, await commands.shareFile(ctx, body));
  });

  app.delete("/v1/documents/shares/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const { id } = idParam.parse(req.params);
    const share = await repo.getById(ctx.tenantId, id);
    if (share) await requireManage(ctx, share.fileId);
    else if (!aclScope(ctx).admin) throw new HttpError(404, "NOT_FOUND", "share not found");
    return sendAccepted(reply, acceptedResponseSchema, await commands.revokeShare(ctx, id));
  });
}
