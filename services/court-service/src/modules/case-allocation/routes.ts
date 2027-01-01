import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { resolveContext, requireRole, HttpError, httpError } from "../../shared/context.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import { verifyDecision, verifyChainLink } from "./domain.js";
import {
  idParam, caseIdParam, allocateBody, decideBody, transferBody, recuseBody, declareConflictBody, versionBody,
  listAllocationsQuery, listConflictsQuery,
} from "./validators.js";

const READ_ROLES = ["registrar", "court_admin", "judge", "court_clerk", "super_admin"];
const ALLOCATE_ROLES = ["registrar", "court_admin", "super_admin"];
const ORDER_ROLES = ["judge", "court_admin", "super_admin"];

/** False when ANY decision on the allocation carried advocate-kind conflict rules it could not evaluate. */
const conflictCheckCompleteOf = (ds: Array<{ inputs: unknown }>): boolean =>
  ds.every((d) => (d.inputs as { factsProvenance?: { conflictCheckComplete?: boolean } })?.factsProvenance?.conflictCheckComplete !== false);

export async function caseAllocationRoutes(app: FastifyInstance): Promise<void> {
  // ── Allocate (202 → command bus). `random` seeds are minted server-side and logged. ──
  app.post("/v1/court/allocations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALLOCATE_ROLES);
    return reply.code(202).send(await commands.allocateCase(ctx, allocateBody.parse(req.body)));
  });
  app.get("/v1/court/allocations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = listAllocationsQuery.parse(req.query);
    const items = await repo.listAllocations(ctx.tenantId, q);
    return reply.send({ items, count: items.length, limit: q.limit, offset: q.offset });
  });
  app.get("/v1/court/allocations/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const allocation = await repo.getAllocation(ctx.tenantId, id);
    if (!allocation) throw httpError("ALLOCATION_NOT_FOUND", `Allocation not found: ${id}`);
    const decisions = await repo.listDecisionsForAllocation(ctx.tenantId, id);
    return reply.send({ allocation, decisions, conflictCheckComplete: conflictCheckCompleteOf(decisions) });
  });

  // ── Manual-with-approval: maker-checker decision ──
  app.post("/v1/court/allocations/:id/decision", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ORDER_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.decideAllocation(ctx, id, decideBody.parse(req.body)));
  });

  // ── Transfer order / recusal ──
  app.post("/v1/court/allocations/:id/transfer", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ORDER_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.transferAllocation(ctx, id, transferBody.parse(req.body)));
  });
  app.post("/v1/court/allocations/:id/recuse", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ORDER_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.recuseAllocation(ctx, id, recuseBody.parse(req.body)));
  });

  // ── §41 audit trail: searchable by case; every decision verifiable from its logged inputs ──
  app.get("/v1/court/cases/:caseId/allocation-trail", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { caseId } = caseIdParam.parse(req.params);
    const [allocations, decisions, recusals] = await Promise.all([
      repo.listAllocations(ctx.tenantId, { caseId, limit: 200, offset: 0 }),
      repo.listDecisionsForCase(ctx.tenantId, caseId),
      repo.listRecusals(ctx.tenantId, caseId),
    ]);
    const byId = new Map(decisions.map((d) => [d.caseSeq, d]));
    const links = decisions.map((d) => ({ decisionId: d.id, caseSeq: d.caseSeq, ...verifyChainLink(d.caseSeq, d.prevHash, byId.get(d.caseSeq - 1) && { caseSeq: d.caseSeq - 1, decisionHash: byId.get(d.caseSeq - 1)!.decisionHash }) }));
    const hashes = decisions.map((d) => ({ d, v: verifyDecision(service.toRecord(d), d.decisionHash) }));
    const chain = {
      length: decisions.length,
      intact: links.every((l) => l.chainOk && l.seqOk) && hashes.every((h) => h.v.hashOk),
      brokenAt: links.filter((l, i) => !(l.chainOk && l.seqOk && hashes[i]!.v.hashOk)).map((l) => l.caseSeq),
    };
    return reply.send({ caseId, allocations, decisions, recusals, chain, conflictCheckComplete: conflictCheckCompleteOf(decisions) });
  });
  app.get("/v1/court/allocation-decisions/:id/verify", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const d = await repo.getDecision(ctx.tenantId, id);
    if (!d) throw httpError("ALLOCATION_NOT_FOUND", `Decision not found: ${id}`);
    const pred = d.caseSeq > 1 ? await repo.getDecisionByCaseSeq(ctx.tenantId, d.caseId, d.caseSeq - 1) : undefined;
    const link = verifyChainLink(d.caseSeq, d.prevHash, pred && { caseSeq: pred.caseSeq, decisionHash: pred.decisionHash });
    return reply.send({ decisionId: d.id, caseSeq: d.caseSeq, method: d.method, seed: d.seed, drawIndex: d.drawIndex, ...verifyDecision(service.toRecord(d), d.decisionHash), ...link });
  });

  // ── Conflict-of-interest rules ──
  app.post("/v1/court/allocation-conflicts", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ORDER_ROLES);
    return reply.code(202).send(await commands.declareConflict(ctx, declareConflictBody.parse(req.body)));
  });
  app.get("/v1/court/allocation-conflicts", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const items = await repo.listConflicts(ctx.tenantId, listConflictsQuery.parse(req.query));
    return reply.send({ items, count: items.length });
  });
  app.post("/v1/court/allocation-conflicts/:id/withdraw", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ORDER_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.withdrawConflict(ctx, id, versionBody.parse(req.body)));
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_FAILED", message: "Invalid request", details: err.issues } });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    _req.log.error({ err }, "case-allocation route error");
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });
}
