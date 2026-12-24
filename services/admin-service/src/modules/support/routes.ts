import { sendAccepted, sendValidated } from "@civitasone/schemas/validate";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { BreakglassSummaryListSchema } from "@civitasone/schemas/web";
import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { z } from "zod";
import { resolveContext, requireSuperAdmin, requireRole, HttpError, TENANT_ADMIN_ROLES } from "../../shared/context.js";
import {
  DataCorrectionError,
  assertJustification,
  assertCorrectionApproverDistinct,
  assertCorrectionPending,
  breakGlassStatus,
} from "./domain.js";
import { breakGlassBody, closeParam, breakGlassListQuery, breakGlassIdParam } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import { publishAdminCommand } from "../../shared/f3-publish.js";
import { COMMANDS } from "../../topics.js";

const CORRECTION_ROLES = [...TENANT_ADMIN_ROLES];

const proposeCorrectionBody = z.object({
  targetTable: z.string().min(1).max(160),
  targetId: z.string().min(1).max(160),
  justification: z.string().min(10).max(2000),
  proposedChange: z.record(z.string(), z.unknown()),
  ticketId: z.string().uuid().optional(),
});
const correctionIdParam = z.object({ id: z.string().uuid() });
const rejectCorrectionBody = z.object({ reason: z.string().min(3).max(1000) });
const listCorrectionsQuery = z.object({
  status: z.enum(["pending", "approved", "rejected"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

function serializeCorrection(row: import("./schema.js").AdminDataCorrectionRow): Record<string, unknown> {
  return {
    id: row.id, targetTable: row.targetTable, targetId: row.targetId,
    justification: row.justification, proposedChange: row.proposedChange,
    ticketId: row.ticketId, status: row.status, proposedBy: row.proposedBy,
    approvedBy: row.approvedBy, approvedAt: row.approvedAt?.toISOString?.() ?? null,
    rejectedReason: row.rejectedReason,
    createdAt: row.createdAt?.toISOString?.() ?? String(row.createdAt),
  };
}

export async function supportRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/support/data-corrections", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CORRECTION_ROLES);
    const q = listCorrectionsQuery.parse(req.query);
    const rows = await repo.listCorrections(ctx.tenantId, q.limit, q.status);
    return reply.send({ data: rows.map(serializeCorrection) });
  });

  app.post("/v1/admin/support/data-corrections", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CORRECTION_ROLES);
    const body = proposeCorrectionBody.parse(req.body);
    assertJustification(body.justification);
    const id = randomUUID();
    await publishAdminCommand(ctx, COMMANDS.f3RouteWrite, id, {
      op: "support_op_0",
      body,
      params: {},
      preId: id,
    });
    return reply.code(202).send({ id, status: "accepted", correlationId: ctx.correlationId });
  });

  app.post("/v1/admin/support/data-corrections/:id/approve", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CORRECTION_ROLES);
    const { id } = correctionIdParam.parse(req.params);

    // Synchronous pre-accept validation: the consumer (f3-consumer.ts's
    // support_op_1 handler) already performs this existence/status/
    // maker-checker check, but only after the route has returned 202 —
    // giving the caller no channel to observe a rejection. Lift an
    // equivalent, read-only check here so an invalid approve is rejected
    // before the command is even published (same pattern as PR #920).
    const correction = await repo.findCorrectionById(id, ctx.tenantId);
    if (!correction) throw new HttpError(404, "NOT_FOUND", "data correction not found");
    assertCorrectionPending(correction.status);
    assertCorrectionApproverDistinct(correction.proposedBy, ctx.actorId);

    await publishAdminCommand(ctx, COMMANDS.f3RouteWrite, id, {
      op: "support_op_1",
      body: {},
      params: { id },
      preId: id,
    });
    return reply.code(202).send({ id, status: "accepted", correlationId: ctx.correlationId });
  });

  app.post("/v1/admin/support/data-corrections/:id/reject", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CORRECTION_ROLES);
    const { id } = correctionIdParam.parse(req.params);
    const body = rejectCorrectionBody.parse(req.body);

    // Same lifted check as approve above (equivalent to f3-consumer.ts's
    // support_op_2 handler): a correction must exist and still be pending to
    // be rejected.
    const correction = await repo.findCorrectionById(id, ctx.tenantId);
    if (!correction) throw new HttpError(404, "NOT_FOUND", "data correction not found");
    assertCorrectionPending(correction.status);

    await publishAdminCommand(ctx, COMMANDS.f3RouteWrite, id, {
      op: "support_op_2",
      body,
      params: { id },
      preId: id,
    });
    return reply.code(202).send({ id, status: "accepted", correlationId: ctx.correlationId });
  });

  app.get("/v1/admin/breakglass", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const q = breakGlassListQuery.parse(req.query);
    const rows = await repo.listBreakGlass(q.limit, q.tenantId);
    sendValidated(reply, BreakglassSummaryListSchema, rows.map((row) => ({
      id: row.id,
      actor: row.actorId,
      actorEmail: "",
      reason: row.reason,
      resourceAccessed: row.ticketId,
      startedAt: new Date(row.openedAt as unknown as string).toISOString(),
      endedAt: row.closedAt?.toISOString(),
      status: breakGlassStatus(row),
    })));
  });

  // GAP-TENANT-ADMIN-BREAKGLASS-DETAIL-01: single break-glass grant by id.
  // Replaces a web page that rendered a hard-coded sample record for every id.
  // Returns only the fields actually stored (no invented resources/approval
  // chain). 404 when the id does not exist so the web page can show not-found.
  app.get("/v1/admin/breakglass/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const { id } = breakGlassIdParam.parse(req.params);
    const q = breakGlassListQuery.pick({ tenantId: true }).parse(req.query);
    const row = await repo.findBreakGlassById(id, q.tenantId);
    if (!row) throw new HttpError(404, "NOT_FOUND", "break-glass grant not found");
    // GAP-TENANT-ADMIN-BREAKGLASS-DETAIL-03: opening a break-glass record is itself
    // a sensitive read; leave a `breakglass.viewed` audit event (viewer + grant) in
    // the transactional outbox. A failed audit write fails the request rather than
    // leaving an unaudited view. The response carries labels/timestamps only --
    // never secret paths or credentials (resourcesAccessed is null until a
    // labels-only source exists).
    await repo.recordBreakGlassViewed(
      { tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId }, row.id, row.tenantId,
    );
    return reply.send({
      id: row.id,
      actor: row.actorId,
      actorEmail: null,
      reason: row.reason,
      startedAt: new Date(row.openedAt as unknown as string).toISOString(),
      endedAt: row.closedAt ? row.closedAt.toISOString() : null,
      status: breakGlassStatus(row),
      // The sweeper's system actor is not a person: report no closer for an auto-expiry.
      closedBy: row.closedAt && row.closeReason !== "auto_expired" ? row.updatedBy : null,
      closeReason: row.closeReason ?? null,
      resourcesAccessed: null,
      approvalChain: null,
    });
  });

  app.post("/v1/admin/support/break-glass", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const body = breakGlassBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.openBreakGlass(ctx, body.tenantId, body.ticketId, body.reason));
  });

  app.patch("/v1/admin/support/break-glass/:id/close", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const { id } = closeParam.parse(req.params);
    // W6 P1: an unknown grant is a 404 here; the consumer's closed_at IS NULL guard stays the race-safe check.
    if (!(await repo.findBreakGlassById(id))) throw new HttpError(404, "NOT_FOUND", "break-glass grant not found");
    return sendAccepted(reply, acceptedResponseSchema, await commands.closeBreakGlass(ctx, id));
  });

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: "VALIDATION_FAILED", message: "Please correct the highlighted fields and try again.", correlationId, retryable: false });
    }
    if (err instanceof DataCorrectionError) {
      return reply.code(err.status).send({ code: err.code, message: err.message, correlationId, retryable: false });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ code: err.code, message: err.message, correlationId, retryable: false });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
  });
}
