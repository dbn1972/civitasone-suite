import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { resolveContext, requireRole, HttpError, httpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { istDateOf } from "../limitation-sla/domain.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  hearingIdParam, adjournmentIdParam, caseIdParam, asOfQuery, listAdjournmentsQuery,
  requestAdjournmentBody, amendAdjournmentBody, decideAdjournmentBody,
} from "./validators.js";

const READ_ROLES = ["registrar", "court_admin", "judge", "court_clerk", "super_admin"];
const REQUEST_ROLES = ["registrar", "court_admin", "court_clerk", "judge", "super_admin"];
const DECIDE_ROLES = ["judge", "registrar", "court_admin", "super_admin"];

/** Wire shape: cost as a paise STRING (BigInt is not JSON-serialisable). */
function serialize(r: repo.AdjournmentRow) {
  return { ...r, costImposedMinor: r.costImposedMinor.toString() };
}

export async function adjournmentRoutes(app: FastifyInstance): Promise<void> {
  // Record an adjournment request against a hearing.
  app.post("/v1/court/hearings/:id/adjournments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REQUEST_ROLES);
    const { id } = hearingIdParam.parse(req.params);
    const body = requestAdjournmentBody.parse(req.body);
    return reply.code(202).send(await commands.requestAdjournment(ctx, id, body, istDateOf(new Date())));
  });

  // Amend an undecided request.
  app.patch("/v1/court/adjournments/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REQUEST_ROLES);
    const { id } = adjournmentIdParam.parse(req.params);
    const body = amendAdjournmentBody.parse(req.body);
    return reply.code(202).send(await commands.amendAdjournment(ctx, id, body));
  });

  // Decide a request (maker-checker: decider != requester).
  app.patch("/v1/court/adjournments/:id/decide", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DECIDE_ROLES);
    const { id } = adjournmentIdParam.parse(req.params);
    const body = decideAdjournmentBody.parse(req.body);
    return reply.code(202).send(await commands.decideAdjournment(ctx, id, body, istDateOf(new Date())));
  });

  app.get("/v1/court/adjournments/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = adjournmentIdParam.parse(req.params);
    const row = await repo.getAdjournment(ctx.tenantId, id);
    if (!row) throw httpError("ADJOURNMENT_NOT_FOUND", `Adjournment not found: ${id}`);
    return reply.send(serialize(row));
  });

  app.get("/v1/court/adjournments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = listAdjournmentsQuery.parse(req.query);
    const items = await repo.listAdjournments(ctx.tenantId, q);
    return reply.send({ items: items.map(serialize), count: items.length });
  });

  // A case's adjournment history + current alert flags (computed; delivery is a deferred consumer).
  app.get("/v1/court/cases/:id/adjournments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const q = asOfQuery.parse(req.query);
    const asOf = q.asOf ?? istDateOf(new Date());
    const rows = await repo.listByCase(ctx.tenantId, id);
    const summary = await scopedRead(async (tx) => {
      if (!(await repo.getCaseRefTx(tx, ctx.tenantId, id))) return null;
      return service.caseAlertSummary(tx, ctx.tenantId, id, rows, asOf);
    });
    if (!summary) throw httpError("CASE_NOT_FOUND", `Case not found: ${id}`);
    return reply.send({
      caseId: id, asOf, items: rows.map(serialize), count: rows.length,
      approvedCount: summary.approvedCount, policy: summary.policy, alertFlags: summary.flags,
    });
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_FAILED", message: "Invalid request", details: err.issues } });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    _req.log.error({ err }, "adjournment route error");
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });
}
