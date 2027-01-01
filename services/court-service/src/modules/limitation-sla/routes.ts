import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { resolveContext, requireRole, HttpError, httpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  caseIdParam, clockIdParam, condonationIdParam, reservedIdParam, asOfQuery,
  computeLimitationBody, fileCondonationBody, decideCondonationBody, slaTransitionBody, extendReservedBody, sweepBody,
} from "./validators.js";
import {
  evaluateClockStatus, daysRemaining, isExpiring, evaluateSla, evaluateReserved, istDateOf,
  DEFAULT_EXPIRY_WARNING_DAYS, type ClockStatus,
} from "./domain.js";

const READ_ROLES = ["registrar", "court_admin", "judge", "court_clerk", "super_admin"];
const WRITE_ROLES = ["registrar", "court_admin", "super_admin"];
const CONDONATION_FILE_ROLES = ["registrar", "court_admin", "court_clerk", "judge", "super_admin"];
const CONDONATION_DECIDE_ROLES = ["judge", "registrar", "court_admin", "super_admin"];
const RESERVED_ROLES = ["judge", "registrar", "court_admin", "super_admin"];
const SWEEP_ROLES = ["court_admin", "super_admin"];

export async function limitationSlaRoutes(app: FastifyInstance): Promise<void> {
  // Compute/refresh a limitation clock for a case.
  app.post("/v1/court/cases/:id/limitation", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const body = computeLimitationBody.parse(req.body);
    return reply.code(202).send(await commands.computeLimitation(ctx, id, body));
  });

  // Limitation + SLA + reserved-order state of a case (evaluated as of ?asOf, default IST today).
  app.get("/v1/court/cases/:id/limitation-sla", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const q = asOfQuery.parse(req.query);
    const asOf = q.asOf ?? istDateOf(new Date());
    const found = await scopedRead((tx) => repo.getCaseCore(tx, ctx.tenantId, id));
    if (!found) throw httpError("CASE_NOT_FOUND", `Case not found: ${id}`);
    const [clocks, condonations, slas, reserved] = await Promise.all([
      repo.listClocksByCase(ctx.tenantId, id), repo.listCondonationsByCase(ctx.tenantId, id),
      repo.listSlaByCase(ctx.tenantId, id), repo.listReservedByCase(ctx.tenantId, id),
    ]);
    return reply.send({
      caseId: id, asOf, targetDisposalDate: slas.find((s) => s.slaKind === service.DISPOSAL_SLA)?.targetDate ?? null,
      limitation: clocks.map((c) => ({
        ...c,
        effectiveStatus: evaluateClockStatus(c as never, asOf) as ClockStatus,
        daysRemaining: daysRemaining(c, asOf),
        expiring: isExpiring(c as never, asOf, DEFAULT_EXPIRY_WARNING_DAYS),
      })),
      condonations,
      sla: slas.map((s) => ({ ...s, evaluation: evaluateSla(service.slaRowToState(s), asOf) })),
      reservedOrders: reserved.map((r) => ({ ...r, evaluation: evaluateReserved(r, asOf) })),
    });
  });

  // File a delay-condonation application against a clock.
  app.post("/v1/court/limitation/:id/condonation", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CONDONATION_FILE_ROLES);
    const { id } = clockIdParam.parse(req.params);
    const body = fileCondonationBody.parse(req.body);
    return reply.code(202).send(await commands.fileCondonation(ctx, id, body));
  });

  // Decide a condonation (maker-checker: decider != applicant).
  app.patch("/v1/court/condonations/:id/decide", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CONDONATION_DECIDE_ROLES);
    const { id } = condonationIdParam.parse(req.params);
    const body = decideCondonationBody.parse(req.body);
    return reply.code(202).send(await commands.decideCondonation(ctx, id, body));
  });

  // Manually pause/resume a case's disposal SLA.
  app.post("/v1/court/cases/:id/sla/transition", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const body = slaTransitionBody.parse(req.body);
    return reply.code(202).send(await commands.transitionSlaManually(ctx, id, body, istDateOf(new Date())));
  });

  // Reserved orders past their statutory limit (as of ?asOf).
  app.get("/v1/court/reserved-orders/overdue", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = asOfQuery.parse(req.query);
    const asOf = q.asOf ?? istDateOf(new Date());
    const items = await repo.listOverdueReserved(ctx.tenantId, asOf, 500);
    return reply.send({ asOf, items: items.map((r) => ({ ...r, evaluation: evaluateReserved(r, asOf) })), count: items.length });
  });

  // Extend a reserved order's expected pronouncement date.
  app.post("/v1/court/reserved-orders/:id/extend", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, RESERVED_ROLES);
    const { id } = reservedIdParam.parse(req.params);
    const body = extendReservedBody.parse(req.body);
    return reply.code(202).send(await commands.extendReservedOrder(ctx, id, body));
  });

  // Sweep for expiring/expired limitation, breached SLAs and overdue reserved orders.
  app.post("/v1/court/limitation-sla/sweep", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, SWEEP_ROLES);
    const body = sweepBody.parse(req.body ?? {});
    return reply.code(202).send(await commands.requestSweep(ctx, body, istDateOf(new Date())));
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_FAILED", message: "Invalid request", details: err.issues } });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    _req.log.error({ err }, "limitation-sla route error");
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });
}
