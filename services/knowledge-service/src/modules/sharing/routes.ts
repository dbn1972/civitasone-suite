import type { FastifyInstance } from "fastify";
import { listQuerySchema, acceptedResponseSchema } from "@civitasone/schemas/common";
import { sendAccepted } from "@civitasone/schemas/validate";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { pathUuid } from "../../shared/params.js";
import { createShareBody } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as docRepo from "../documents/repo.js";
import { clearedScope } from "../documents/clearance.js";

const ROLES = ["knowledge_user", "knowledge_admin", "super_admin"];

/**
 * DEF-34: sharing is access control, so managing it is owner/admin only. A document the caller cannot read is a 404
 * (never confirm it exists); a readable document they do not own is a 403. knowledge_admin/super_admin (null scope) pass.
 */
async function assertCanManageDocument(ctx: ReturnType<typeof resolveContext>, documentId: string): Promise<void> {
  const scope = clearedScope(ctx);
  if (!scope) return;
  if (!(await docRepo.getById(ctx.tenantId, documentId, scope))) throw new HttpError(404, "NOT_FOUND", "document not found");
  if ((await docRepo.getOwner(ctx.tenantId, documentId)) !== ctx.actorId) {
    throw new HttpError(403, "FORBIDDEN", "only the document owner or a knowledge administrator may manage its shares");
  }
}

/** A non-admin may see/revoke a share they created or received, or any share on a document they own. */
async function canSeeShare(ctx: ReturnType<typeof resolveContext>, share: { documentId: string; createdBy: string; sharedWith: string }, manage: boolean): Promise<boolean> {
  if (!clearedScope(ctx)) return true;
  if (share.createdBy === ctx.actorId || (!manage && share.sharedWith === ctx.actorId)) return true;
  return (await docRepo.getOwner(ctx.tenantId, share.documentId)) === ctx.actorId;
}

export async function sharingRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/knowledge/shares", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const q = listQuerySchema.parse(req.query);
    const data = clearedScope(ctx)
      ? await repo.listForActor(ctx.tenantId, ctx.actorId, q.limit, q.offset)
      : await repo.listByTenant(ctx.tenantId, q.limit, q.offset);
    return reply.send(data);
  });

  app.get("/v1/knowledge/shares/document/:documentId", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const documentId = pathUuid(req.params, "documentId");
    await assertCanManageDocument(ctx, documentId);
    const data = await repo.listByDocument(ctx.tenantId, documentId);
    return reply.send(data);
  });

  app.get("/v1/knowledge/shares/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const id = pathUuid(req.params);
    const share = await repo.getById(ctx.tenantId, id);
    if (!share || !(await canSeeShare(ctx, share, false))) throw new HttpError(404, "NOT_FOUND", "share not found");
    return reply.send(share);
  });

  app.post("/v1/knowledge/shares", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const body = createShareBody.parse(req.body);
    await assertCanManageDocument(ctx, body.documentId);
    return sendAccepted(reply, acceptedResponseSchema, await commands.shareCreate(ctx, body));
  });

  app.delete("/v1/knowledge/shares/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const id = pathUuid(req.params);
    if (clearedScope(ctx)) {
      const share = await repo.getById(ctx.tenantId, id);
      if (!share || !(await canSeeShare(ctx, share, true))) throw new HttpError(404, "NOT_FOUND", "share not found");
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.shareRevoke(ctx, id));
  });
}
