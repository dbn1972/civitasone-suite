/**
 * Post-register routes — sanctioned-strength control (posts, not people).
 *
 *   proposals  create | abolish | convert | upgrade | downgrade | temporary  (maker-checker: approver != proposer)
 *   reports    strength / vacancies / salary budget as of a date
 *   rosters    reservation roster (200/100/13-point) with fill / backlog / carry-forward
 */
import { z } from "zod";
import { sendAccepted } from "@civitasone/schemas/validate";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import type { FastifyInstance } from "fastify";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { COMMANDS } from "../../topics.js";
import * as commands from "./commands.js";
import * as queries from "./queries.js";
import { DomainError, assertCanDecide, assertLevelDirection, assertPointTransition, ROSTER_MODELS } from "./domain.js";

const WRITE_ROLES = ["estab_officer", "estab_admin", "super_admin"];
const READ_ROLES = [...WRITE_ROLES, "audit_officer", "finance_officer"];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const paiseField = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const idParam = z.object({ id: z.string().uuid() });
const asOfQuery = z.object({
  asOf: isoDate,
  groupBy: z.enum(["cadre", "grade", "office", "unit"]).default("cadre"),
});
const listQuery = z.object({
  asOf: isoDate.optional(), cadreId: z.string().uuid().optional(),
  limit: z.coerce.number().int().positive().max(200).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});

const cost = { annualPayPaise: paiseField.optional(), annualAllowancesPaise: paiseField.optional(), costBasis: z.string().max(500).optional() };
const common = { sanctionOrderRef: z.string().min(3).max(200), effectiveDate: isoDate };
const newPost = z.object({
  postNumber: z.string().min(3).max(48), cadreId: z.string().uuid(), designation: z.string().min(2), payLevel: z.string().min(1).max(16),
  orgUnit: z.string().min(2), office: z.string().min(2), sanctionedCount: z.number().int().positive().max(100000),
  sanctionOrderDate: isoDate, ...cost,
});
const revised = z.object({
  postNumber: z.string().min(3).max(48), sanctionOrderDate: isoDate,
  cadreId: z.string().uuid().optional(), designation: z.string().min(2).optional(), payLevel: z.string().min(1).max(16).optional(),
  orgUnit: z.string().min(2).optional(), office: z.string().min(2).optional(), ...cost,
});
const proposalBody = z.discriminatedUnion("actionType", [
  z.object({ actionType: z.literal("create"), ...common, details: newPost }),
  z.object({ actionType: z.literal("temporary"), ...common, details: newPost.extend({ effectiveTo: isoDate }) }),
  z.object({ actionType: z.literal("abolish"), ...common, targetPostId: z.string().uuid() }),
  z.object({ actionType: z.literal("convert"), ...common, targetPostId: z.string().uuid(), details: revised }),
  z.object({ actionType: z.literal("upgrade"), ...common, targetPostId: z.string().uuid(), details: revised.extend({ payLevel: z.string().min(1).max(16) }) }),
  z.object({ actionType: z.literal("downgrade"), ...common, targetPostId: z.string().uuid(), details: revised.extend({ payLevel: z.string().min(1).max(16) }) }),
]);

const rosterBody = z.object({
  cadreId: z.string().uuid(), name: z.string().min(3).max(120), model: z.enum(["200_point", "100_point", "13_point"]),
  points: z.array(z.object({ pointNo: z.number().int().positive(), category: z.enum(["UR", "SC", "ST", "OBC", "EWS"]) })).optional(),
  quotasPct: z.record(z.number().min(0).max(100)).optional(),
});
const pointParam = z.object({ id: z.string().uuid(), n: z.coerce.number().int().positive() });

/** Domain errors raised by pre-checks map to HTTP the same way the consumer's terminal rejections read. */
function guard(fn: () => void): void {
  try { fn(); } catch (err) {
    if (err instanceof DomainError) {
      throw new HttpError(err.code === "MAKER_CHECKER_VIOLATION" ? 403 : 409, err.code === "INVALID_STATE" ? "INVALID_STATE" : err.code, err.message);
    }
    throw err;
  }
}

async function loadPending(ctx: { tenantId: string; actorId: string }, id: string) {
  const prop = await queries.getProposal(ctx.tenantId, id);
  if (!prop) throw new HttpError(404, "NOT_FOUND", "proposal not found");
  guard(() => assertCanDecide(prop, ctx.actorId));
  return prop;
}

export async function postRegisterRoutes(app: FastifyInstance): Promise<void> {
  const base = "/v1/estab/post-register";

  // ── Cadres ────────────────────────────────────────────────────────────────
  app.post(`${base}/cadres`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, WRITE_ROLES);
    const body = z.object({
      code: z.string().min(2).max(32), name: z.string().min(2),
      serviceGroup: z.enum(["Group A", "Group B", "Group C", "Group D"]),
    }).parse(req.body);
    if (await queries.countCadreByCode(ctx.tenantId, body.code) > 0) throw new HttpError(409, "CADRE_EXISTS", `cadre ${body.code} already exists`);
    return sendAccepted(reply, acceptedResponseSchema, await commands.createCadre(ctx, body));
  });
  app.get(`${base}/cadres`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    return reply.send({ data: await queries.listCadres(ctx.tenantId) });
  });

  // ── Posts (read) ──────────────────────────────────────────────────────────
  app.get(`${base}/posts`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const q = listQuery.parse(req.query);
    return reply.send(await queries.listPosts(ctx.tenantId, q, q.limit, q.offset));
  });
  app.get(`${base}/posts/:id`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const post = await queries.getPost(ctx.tenantId, id);
    if (!post) throw new HttpError(404, "NOT_FOUND", "post not found");
    return reply.send({ data: post });
  });
  app.post(`${base}/posts/:id/filled-count`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    const body = z.object({ asOfDate: isoDate, filledCount: z.number().int().nonnegative().max(100000), source: z.enum(["manual", "hrms"]).optional() }).parse(req.body);
    if (!(await queries.getPost(ctx.tenantId, id))) throw new HttpError(404, "NOT_FOUND", "post not found");
    return sendAccepted(reply, acceptedResponseSchema, await commands.recordFilled(ctx, id, body));
  });
  app.post(`${base}/posts/:id/cost`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    const body = z.object({ annualPayPaise: paiseField, annualAllowancesPaise: paiseField, costBasis: z.string().max(500).optional() }).parse(req.body);
    const post = await queries.getPost(ctx.tenantId, id);
    if (!post) throw new HttpError(404, "NOT_FOUND", "post not found");
    if (post.status !== "active") throw new HttpError(409, "POST_NOT_ACTIVE", `post is ${post.status}`);
    return sendAccepted(reply, acceptedResponseSchema, await commands.setCost(ctx, id, body));
  });

  // ── Proposals (maker-checker) ─────────────────────────────────────────────
  app.post(`${base}/proposals`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, WRITE_ROLES);
    const body = proposalBody.parse(req.body);
    if ("targetPostId" in body) {
      const target = await queries.getPost(ctx.tenantId, body.targetPostId);
      if (!target) throw new HttpError(404, "NOT_FOUND", "target post not found");
      if (target.status !== "active") throw new HttpError(409, "POST_NOT_ACTIVE", `target post is ${target.status}`);
      if (body.effectiveDate <= target.effectiveFrom) throw new HttpError(409, "EFFECTIVE_DATE_TOO_EARLY", "effective date must fall after the line's own effective-from date");
      if (body.actionType === "upgrade" || body.actionType === "downgrade") {
        guard(() => assertLevelDirection(body.actionType as "upgrade" | "downgrade", target.payLevel, body.details.payLevel));
      }
    }
    if (body.actionType === "temporary" && body.details.effectiveTo < body.effectiveDate) {
      throw new HttpError(422, "INVALID_PERIOD", "a temporary sanction needs an end date on or after its effective date");
    }
    if ("details" in body) {
      if (await queries.postNumberTaken(ctx.tenantId, body.details.postNumber)) throw new HttpError(409, "POST_NUMBER_EXISTS", `post number ${body.details.postNumber} is already registered`);
      if (body.details.cadreId && !(await queries.getCadre(ctx.tenantId, body.details.cadreId))) throw new HttpError(404, "NOT_FOUND", "cadre not found");
    }
    const { actionType, sanctionOrderRef, effectiveDate } = body;
    const out = await commands.propose(ctx, {
      actionType, sanctionOrderRef, effectiveDate,
      targetPostId: "targetPostId" in body ? body.targetPostId : undefined,
      details: "details" in body ? body.details : {},
    });
    return sendAccepted(reply, acceptedResponseSchema, out);
  });
  app.get(`${base}/proposals`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const { status } = z.object({ status: z.enum(["pending", "approved", "rejected"]).optional() }).parse(req.query);
    return reply.send({ data: await queries.listProposals(ctx.tenantId, status) });
  });
  app.get(`${base}/proposals/:id`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const prop = await queries.getProposal(ctx.tenantId, id);
    if (!prop) throw new HttpError(404, "NOT_FOUND", "proposal not found");
    return reply.send({ data: prop });
  });
  app.post(`${base}/proposals/:id/approve`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    await loadPending(ctx, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.approve(ctx, id));
  });
  app.post(`${base}/proposals/:id/reject`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    const { remarks } = z.object({ remarks: z.string().min(3).max(1000) }).parse(req.body);
    await loadPending(ctx, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.reject(ctx, id, remarks));
  });

  // ── Reports (as-of) ───────────────────────────────────────────────────────
  app.get(`${base}/strength`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const q = asOfQuery.parse(req.query);
    return reply.send({ data: await queries.cadreStrength(ctx.tenantId, q.asOf, q.groupBy) });
  });
  app.get(`${base}/vacancies`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const q = asOfQuery.parse(req.query);
    return reply.send({ data: await queries.vacancies(ctx.tenantId, q.asOf, q.groupBy) });
  });
  app.get(`${base}/budget`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const q = asOfQuery.parse(req.query);
    return reply.send({ data: await queries.salaryBudget(ctx.tenantId, q.asOf, q.groupBy) });
  });

  // ── Reservation rosters ───────────────────────────────────────────────────
  app.post(`${base}/rosters`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, WRITE_ROLES);
    const body = rosterBody.parse(req.body);
    if (!(await queries.getCadre(ctx.tenantId, body.cadreId))) throw new HttpError(404, "NOT_FOUND", "cadre not found");
    if (body.points && body.points.length !== ROSTER_MODELS[body.model]) {
      throw new HttpError(422, "ROSTER_SIZE", `a ${body.model} roster needs exactly ${ROSTER_MODELS[body.model]} points`);
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.createRoster(ctx, body));
  });
  app.get(`${base}/rosters`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    return reply.send({ data: await queries.listRosters(ctx.tenantId) });
  });
  app.get(`${base}/rosters/:id`, async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const r = await queries.getRoster(ctx.tenantId, id);
    if (!r) throw new HttpError(404, "NOT_FOUND", "roster not found");
    return reply.send({ data: r });
  });
  const pointRoute = (suffix: string, topic: string, bodySchema: z.ZodType<Record<string, unknown>>, extra?: (ctx: { tenantId: string }, body: Record<string, unknown>) => Promise<void>) =>
    app.post(`${base}/rosters/:id/points/:n/${suffix}`, async (req, reply) => {
      const ctx = resolveContext(req); requireRole(ctx, WRITE_ROLES);
      const { id, n } = pointParam.parse(req.params);
      const body = bodySchema.parse(req.body ?? {});
      const r = await queries.getRoster(ctx.tenantId, id);
      const pt = r?.points.find((x) => x.pointNo === n);
      if (!r || !pt) throw new HttpError(404, "NOT_FOUND", "roster point not found");
      const action = suffix === "fill" ? "fill" : suffix === "backlog" ? "backlog" : "carry_forward";
      guard(() => { assertPointTransition(action, pt.status, pt.category); });
      if (extra) await extra(ctx, body);
      return sendAccepted(reply, acceptedResponseSchema, await commands.pointAction(ctx, topic, id, n, body));
    });
  pointRoute("fill", COMMANDS.rosterPointFill, z.object({
    incumbentRef: z.string().min(2).max(200), filledOn: isoDate, postId: z.string().uuid().optional(),
  }), async (ctx, body) => {
    if (body.postId && !(await queries.getPost(ctx.tenantId, String(body.postId)))) throw new HttpError(404, "NOT_FOUND", "post not found");
  });
  pointRoute("backlog", COMMANDS.rosterPointBacklog, z.object({}));
  pointRoute("carry-forward", COMMANDS.rosterPointCarryForward, z.object({ fromYear: z.number().int().min(1950).max(2100) }));
}

