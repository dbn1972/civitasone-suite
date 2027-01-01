import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { resolveContext, requireRole, HttpError, httpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { istDateOf } from "../limitation-sla/domain.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  idParam, courtIdParam, registerOfficerBody, updateOfficerBody, versionBody, listOfficersQuery, assignBody,
  additionalChargeBody, endAssignmentBody, transferBody, substituteBody, asOfQuery, officerAssignmentsQuery, activeByTypeQuery,
} from "./validators.js";
import { sortHistory, isActiveOn } from "./domain.js";

const READ_ROLES = ["registrar", "court_admin", "judge", "court_clerk", "super_admin"];
const WRITE_ROLES = ["court_admin", "super_admin"];
const today = (): string => istDateOf(new Date());

const present = (h: repo.HolderRow & { coveredBy?: string[]; covered?: boolean }) => ({
  ...h.assignment, additionalCharge: h.assignment.assignmentType === "additional_charge", officer: h.officer,
  ...(h.covered === undefined ? {} : { coveredBy: h.coveredBy, covered: h.covered }),
});

export async function courtOfficerRoutes(app: FastifyInstance): Promise<void> {
  // ── Designation master (config-driven, §47): effective set = tenant config, else the §8.1 fallback ──
  app.get("/v1/court/officers/designations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const items = [...(await scopedRead((tx) => service.resolveDesignationsTx(tx, ctx.tenantId)))].sort();
    return reply.send({ items, count: items.length, namespace: "officer_designation" });
  });

  // ── Officer master ──
  app.post("/v1/court/officers", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    return reply.code(202).send(await commands.registerOfficer(ctx, registerOfficerBody.parse(req.body)));
  });
  app.get("/v1/court/officers", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = listOfficersQuery.parse(req.query);
    const items = await repo.listOfficers(ctx.tenantId, q);
    return reply.send({ items, count: items.length, limit: q.limit, offset: q.offset });
  });
  app.get("/v1/court/officers/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const o = await repo.getOfficer(ctx.tenantId, id);
    if (!o) throw httpError("OFFICER_NOT_FOUND", `Officer not found: ${id}`);
    return reply.send(o);
  });
  app.patch("/v1/court/officers/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.updateOfficer(ctx, id, updateOfficerBody.parse(req.body)));
  });
  app.post("/v1/court/officers/:id/deactivate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.deactivateOfficer(ctx, id, versionBody.parse(req.body)));
  });
  app.post("/v1/court/officers/:id/reactivate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.reactivateOfficer(ctx, id, versionBody.parse(req.body)));
  });

  // ── Assignment lifecycle ──
  app.post("/v1/court/officers/:id/assignments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.assignOfficer(ctx, id, assignBody.parse(req.body)));
  });
  app.post("/v1/court/officers/:id/additional-charge", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.setAdditionalCharge(ctx, id, additionalChargeBody.parse(req.body)));
  });
  app.post("/v1/court/officers/assignments/:id/end", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.endAssignment(ctx, id, endAssignmentBody.parse(req.body)));
  });
  app.post("/v1/court/officers/assignments/:id/transfer", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.transferAssignment(ctx, id, transferBody.parse(req.body)));
  });
  app.post("/v1/court/officers/assignments/:id/substitute", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.setSubstitute(ctx, id, substituteBody.parse(req.body)));
  });

  // ── As-of / history queries ──
  app.get("/v1/court/officers/assignments/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const a = await repo.getAssignment(ctx.tenantId, id);
    if (!a) throw httpError("ASSIGNMENT_NOT_FOUND", `Assignment not found: ${id}`);
    return reply.send(a);
  });
  app.get("/v1/court/officers/assignments/active", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = activeByTypeQuery.parse(req.query);
    const asOf = q.asOf ?? today();
    const rows = await repo.listActiveByType(ctx.tenantId, q.kind, asOf, q.courtId);
    return reply.send({ asOf, kind: q.kind, items: rows.map(present), count: rows.length });
  });
  app.get("/v1/court/officers/:id/assignments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const q = officerAssignmentsQuery.parse(req.query);
    if (!(await repo.getOfficer(ctx.tenantId, id))) throw httpError("OFFICER_NOT_FOUND", `Officer not found: ${id}`);
    let items = sortHistory(await repo.listAssignmentsByOfficer(ctx.tenantId, id));
    const asOf = q.asOf ?? (q.onlyActive ? today() : undefined);
    if (asOf) items = items.filter((a) => isActiveOn(a, asOf));
    return reply.send({ officerId: id, ...(asOf ? { asOf } : {}), items: items.map((a) => ({ ...a, additionalCharge: a.assignmentType === "additional_charge" })), count: items.length });
  });
  app.get("/v1/court/officers/courts/:courtId/holders", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { courtId } = courtIdParam.parse(req.params);
    const q = asOfQuery.parse(req.query);
    const asOf = q.asOf ?? today();
    const holders = await scopedRead((tx) => service.currentHoldersTx(tx, ctx.tenantId, courtId, asOf, q));
    return reply.send({ courtId, asOf, items: holders.map((h) => present({ assignment: h, officer: h.officer, coveredBy: h.coveredBy, covered: h.covered })), count: holders.length });
  });
  app.get("/v1/court/officers/courts/:courtId/history", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { courtId } = courtIdParam.parse(req.params);
    const rows = await repo.listCourtHistory(ctx.tenantId, courtId);
    const sorted = sortHistory(rows.map((r) => ({ ...r.assignment, officer: r.officer })));
    return reply.send({ courtId, items: sorted.map((a) => ({ ...a, additionalCharge: a.assignmentType === "additional_charge" })), count: sorted.length });
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_FAILED", message: "Invalid request", details: err.issues } });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    _req.log.error({ err }, "court-officer route error");
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });
}
