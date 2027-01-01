import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { resolveContext, requireRole, HttpError, httpError } from "../../shared/context.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import { bigintsToStrings, outstandingOf, netOf, formatRupees, istDateOf } from "./domain.js";
import {
  idParam, listSchedulesQuery, createScheduleBody, amendScheduleBody, computeQuery, assessBody, listAssessmentsQuery,
  recordPaymentBody, reconcileBody, requestAdjustmentBody, decideAdjustmentBody,
} from "./validators.js";
import type { FeeAssessmentRow } from "./schema.js";
import { z } from "zod";

const READ_ROLES = ["registrar", "court_admin", "judge", "court_clerk", "super_admin"];
/** Maintain the fee schedule (rates are policy). */
const SCHEDULE_ROLES = ["court_admin", "super_admin"];
/** Assess a fee, record a payment, request an exemption/waiver/refund: registry-side staff. */
const COUNTER_ROLES = ["registrar", "court_admin", "court_clerk", "super_admin"];
/** Decide an exemption/waiver/refund, reconcile payments: the narrower approving authority (maker != checker). */
const APPROVE_ROLES = ["registrar", "court_admin", "judge", "super_admin"];
const RECONCILE_ROLES = ["registrar", "court_admin", "super_admin"];

/**
 * Serialise a DB row for the wire. Every BigInt paise value becomes a decimal STRING
 * (JSON.stringify throws on BigInt) — `*Minor` fields are strings, never numbers/floats.
 */
const wire = (row: unknown): Record<string, unknown> => bigintsToStrings(row) as Record<string, unknown>;

function assessmentView(a: FeeAssessmentRow): Record<string, unknown> {
  const m = { grossMinor: a.grossMinor, exemptionMinor: a.exemptionMinor, waiverMinor: a.waiverMinor, paidMinor: a.paidMinor, refundedMinor: a.refundedMinor };
  return { ...wire(a), outstandingMinor: outstandingOf(m).toString(), netDisplay: formatRupees(netOf(m)) };
}

export async function courtFeeRoutes(app: FastifyInstance): Promise<void> {
  // ── Fee schedule (§47 config-driven, effective-dated) ──
  app.post("/v1/court/fees/schedules", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, SCHEDULE_ROLES);
    return reply.code(202).send(await commands.createSchedule(ctx, createScheduleBody.parse(req.body)));
  });
  app.get("/v1/court/fees/schedules", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = listSchedulesQuery.parse(req.query);
    let items = await repo.listSchedules(ctx.tenantId, { feeType: q.feeType, includeInactive: q.includeInactive });
    if (q.asOf) {
      const asOf = q.asOf;
      items = items.filter((s) => s.effectiveFrom <= asOf && (s.effectiveTo === null || s.effectiveTo >= asOf));
    }
    return reply.send({ items: items.map(wire), count: items.length });
  });
  app.patch("/v1/court/fees/schedules/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, SCHEDULE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.amendSchedule(ctx, id, amendScheduleBody.parse(req.body)));
  });

  // ── Compute (read-only preview) + assess (202) ──
  app.get("/v1/court/fees/compute", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = computeQuery.extend({ caseId: z.string().uuid().optional() }).parse(req.query);
    const r = await commands.computeFeePreview(ctx, q);
    return reply.send(wire({ ...r, asOf: r.asOf ?? istDateOf(new Date()), totalDisplay: formatRupees(r.breakdown.totalMinor) }));
  });
  app.post("/v1/court/fees/assessments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, COUNTER_ROLES);
    return reply.code(202).send(await commands.assess(ctx, assessBody.parse(req.body)));
  });
  app.get("/v1/court/fees/assessments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = listAssessmentsQuery.parse(req.query);
    const items = await repo.listAssessments(ctx.tenantId, { caseId: q.caseId, status: q.status, courtId: q.courtId === "any" ? undefined : q.courtId, limit: q.limit });
    return reply.send({ items: items.map(assessmentView), count: items.length });
  });
  app.get("/v1/court/fees/assessments/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const a = await repo.getAssessment(ctx.tenantId, id);
    if (!a) throw httpError("FEE_NOT_FOUND", `Fee assessment not found: ${id}`);
    const [payments, adjustments] = await Promise.all([repo.listPayments(ctx.tenantId, id), repo.listAdjustments(ctx.tenantId, id)]);
    return reply.send({ ...assessmentView(a), payments: payments.map(wire), adjustments: adjustments.map(wire) });
  });

  // ── Payment + e-receipt + reconciliation ──
  app.post("/v1/court/fees/assessments/:id/payments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, COUNTER_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.recordPayment(ctx, id, recordPaymentBody.parse(req.body)));
  });
  app.get("/v1/court/fees/payments/:id/receipt", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const p = await repo.getPayment(ctx.tenantId, id);
    if (!p) throw httpError("FEE_NOT_FOUND", `Fee payment not found: ${id}`);
    const a = await repo.getAssessment(ctx.tenantId, p.assessmentId);
    return reply.send({
      receiptNo: p.receiptNo, issuedAt: p.receiptIssuedAt, paymentId: p.id, assessmentId: p.assessmentId, caseId: a?.caseId ?? null,
      feeType: a?.feeType ?? null, amountMinor: p.amountMinor.toString(), amountDisplay: formatRupees(p.amountMinor),
      mode: p.mode, paymentRef: p.paymentRef, treasuryRef: p.treasuryRef, paidAt: p.paidAt,
      refundedMinor: p.refundedMinor.toString(), reconciliationStatus: p.reconciliationStatus, status: p.status,
    });
  });
  app.post("/v1/court/fees/payments/:id/reconcile", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, RECONCILE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.reconcilePayment(ctx, id, reconcileBody.parse(req.body)));
  });

  // ── Exemption / waiver / refund (maker-checker) ──
  app.post("/v1/court/fees/assessments/:id/adjustments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, COUNTER_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.requestAdjustment(ctx, id, requestAdjustmentBody.parse(req.body)));
  });
  app.post("/v1/court/fees/adjustments/:id/decide", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, APPROVE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.decideAdjustment(ctx, id, decideAdjustmentBody.parse(req.body)));
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_FAILED", message: "Invalid request", details: err.issues } });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    _req.log.error({ err }, "court-fee route error");
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });
}
