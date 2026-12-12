import { sendAccepted } from "@civitasone/schemas/validate";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { createEntryBody, physicalVerificationBody, rejectPhysicalVerificationBody, ledgerQueryParams, valuationQueryParams, idParam } from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as valuationQueries from "../valuation/queries.js";

const STOCK_ROLES  = ["stock_manager", "stock_admin", "super_admin", "procurement_officer"];
// DEF-49: deciding a physical-verification count. Subset of STOCK_ROLES (no new roles); the maker can never decide
// their own count whatever their role.
const APPROVE_ROLES = ["stock_manager", "stock_admin", "super_admin"];
const READER_ROLES = [...STOCK_ROLES, "audit_officer", "finance_officer"];

export async function entryRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/stock/entries", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, STOCK_ROLES);
    const body = createEntryBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.createEntry(ctx, body));
  });

  app.get("/v1/stock/ledger", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = ledgerQueryParams.parse(req.query);
    const ledgerOpts: { from?: string; to?: string; warehouseId?: string; limit: number; offset: number } = { limit: q.limit, offset: q.offset };
    if (q.from !== undefined) ledgerOpts.from = q.from;
    if (q.to !== undefined) ledgerOpts.to = q.to;
    if (q.warehouseId !== undefined) ledgerOpts.warehouseId = q.warehouseId;
    const rows = await repo.findLedger(ctx.tenantId, q.itemId ?? null, ledgerOpts);
    return reply.send({
      data: rows.map((row) => ({
        ...row,
        rateMinor: row.rateMinor?.toString?.() ?? row.rateMinor,
      })),
      limit: q.limit,
      offset: q.offset,
    });
  });

  app.get("/v1/stock/valuation", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = valuationQueryParams.parse(req.query);
    const warehouseId = q.warehouseId ?? "00000000-0000-4000-8000-000000000000";
    const rate = await valuationQueries.getValuationRate(ctx.tenantId, q.itemId, warehouseId);
    if (!rate) throw new HttpError(404, "NOT_FOUND", "valuation rate not found");
    return reply.send({ ...rate, rateMinor: rate.rateMinor.toString() });
  });

  app.post("/v1/stock/physical-verification", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, STOCK_ROLES);
    const body = physicalVerificationBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.createPhysicalVerification(ctx, body));
  });

  app.get("/v1/stock/physical-verification/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { id } = idParam.parse(req.params);
    const rec = await repo.findPhysicalVerification(id, ctx.tenantId);
    if (!rec) throw new HttpError(404, "NOT_FOUND", "physical verification not found");
    return reply.send(rec);
  });

  app.post("/v1/stock/physical-verification/:id/approve", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, APPROVE_ROLES);
    const { id } = idParam.parse(req.params);
    const rec = await repo.findPhysicalVerification(id, ctx.tenantId);
    if (!rec) throw new HttpError(404, "NOT_FOUND", "physical verification not found");
    // Maker != checker, for every role. The consumer re-enforces it where the stock actually changes.
    if (rec.createdBy === ctx.actorId) {
      throw new HttpError(403, "MAKER_CHECKER", "the user who recorded a physical verification cannot approve it");
    }
    if (rec.status !== "pending_approval") {
      throw new HttpError(409, "NOT_PENDING_APPROVAL", `physical verification is already ${rec.status}`);
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.approvePhysicalVerification(ctx, id));
  });

  app.post("/v1/stock/physical-verification/:id/reject", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, APPROVE_ROLES);
    const { id } = idParam.parse(req.params);
    const body = rejectPhysicalVerificationBody.parse(req.body ?? {});
    const rec = await repo.findPhysicalVerification(id, ctx.tenantId);
    if (!rec) throw new HttpError(404, "NOT_FOUND", "physical verification not found");
    if (rec.createdBy === ctx.actorId) {
      throw new HttpError(403, "MAKER_CHECKER", "the user who recorded a physical verification cannot reject it");
    }
    if (rec.status !== "pending_approval") {
      throw new HttpError(409, "NOT_PENDING_APPROVAL", `physical verification is already ${rec.status}`);
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.rejectPhysicalVerification(ctx, id, body.reason));
  });

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) return reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId });
    if (err instanceof HttpError) return reply.code(err.status).send({ code: err.code, message: err.message, correlationId });
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId });
  });
}
