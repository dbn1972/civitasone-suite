import { randomUUID } from "node:crypto";
import { publishF3Write } from "../../shared/f3-publish.js";
/**
 * Deputation lifecycle (depute-out / repatriate).
 *
 *  POST /v1/hrms/employees/:id/deputations          create (depute OUT)
 *  GET  /v1/hrms/employees/:id/deputations          list for employee
 *  GET  /v1/hrms/deputations/:depId                 read one
 *  POST /v1/hrms/deputations/:depId/repatriate      repatriate (close, restore parent posting)
 *  POST /v1/hrms/deputations/:depId/cancel          cancel (restore parent posting)
 *  PATCH /v1/hrms/deputations/:depId/pay-terms      deputation-order pay terms (PAY-PROFILES)
 *
 * PAY-PROFILES: a deputation may also be recorded as deputed-IN (direction
 * "in": an employee of another organisation serving here). That does not
 * switch posting -- the employee is already posted here -- and has no
 * internal parent department. Pay terms (Option A parent scale / Option B
 * post scale, station type, parent/post basic, DA source, foreign service)
 * only influence pay once an APPROVED pay profile references the deputation.
 *
 * On depute-OUT the employee's effective reporting (managerId) and posting
 * (departmentId) are switched to the borrowing assignment, and the parent
 * values are snapshotted on the deputation row. On repatriation/cancel the
 * snapshot is restored. The deputation (duty) allowance is stored in paise.
 * Service-book entries are written for both depute and repatriation.
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z, ZodError } from "zod";
import { and, eq } from "drizzle-orm";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { hrmsEmployees } from "../employee/schema.js";
import * as repo from "./repo.js";
import type { DeputationRow } from "./schema.js";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { payTermsShape, payTermsSchema, payTermsPatchSchema, payTermsColumns, mergedTermsError, moneyChanges } from "./pay-terms.js";
import { liveProfileReferencesDeputation } from "../pay-profile/repo.js";

const HR_ROLES = ["hr_admin", "hr_officer", "super_admin"];
// Pay terms move money once a pay profile points at the deputation.
const PAY_TERMS_ROLES = ["hr_admin", "payroll_admin", "super_admin"];
const idParam = z.object({ id: z.string().uuid() });
const depParam = z.object({ depId: z.string().uuid() });

function jsonSafe(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (Array.isArray(v)) return v.map(jsonSafe);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = jsonSafe(val);
    return out;
  }
  return v;
}

async function mustEmployee(tenantId: string, id: string) {
  const rows = await scopedRead((tx) => tx.select().from(hrmsEmployees)
    .where(and(eq(hrmsEmployees.id, id), eq(hrmsEmployees.tenantId, tenantId))).limit(1));
  const emp = rows[0];
  if (!emp) throw new HttpError(404, "NOT_FOUND", "employee not found");
  return emp;
}

async function mustDeputation(tenantId: string, depId: string): Promise<DeputationRow> {
  const dep = await repo.findById(tenantId, depId);
  if (!dep) throw new HttpError(404, "NOT_FOUND", "deputation not found");
  return dep;
}

export async function deputationRoutes(app: FastifyInstance): Promise<void> {
  // --- depute OUT -----------------------------------------------------------
  app.post("/v1/hrms/employees/:id/deputations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = z.object({
      parentCadre: z.string().min(1).max(120),
      borrowingDepartment: z.string().min(1).max(160),
      borrowingDepartmentId: z.string().uuid().optional(),
      borrowingManagerId: z.string().uuid().optional(),
      deputationAllowanceMinor: z.coerce.number().int().min(0).default(0),
      tenureFrom: z.string(),
      tenureTo: z.string(),
      orderRef: z.string().max(120).optional(),
      remarks: z.string().max(2000).optional(),
      ...payTermsShape,
    }).parse(req.body);

    if (new Date(body.tenureTo) <= new Date(body.tenureFrom)) {
      throw new HttpError(400, "INVALID_TENURE", "tenureTo must be after tenureFrom");
    }
    const termsError = mergedTermsError(null, payTermsColumns(payTermsSchema.parse(body)));
    if (termsError) throw new HttpError(422, termsError, `deputation pay terms incomplete: ${termsError}`);

    await mustEmployee(ctx.tenantId, id);
    const existing = await repo.findActiveByEmployee(ctx.tenantId, id);
    if (existing) throw new HttpError(409, "ALREADY_DEPUTED", "employee already has an active deputation");

    const depId = randomUUID();
    await publishF3Write(ctx, "deputation_routes__0", depId, { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });

    return reply.code(201).send(jsonSafe({
      id: depId, employeeId: id, status: "active",
      parentCadre: body.parentCadre, borrowingDepartment: body.borrowingDepartment,
      deputationAllowanceMinor: BigInt(body.deputationAllowanceMinor),
      tenureFrom: body.tenureFrom, tenureTo: body.tenureTo,
    })) as any;
  });

  app.get("/v1/hrms/employees/:id/deputations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const rows = await repo.listByEmployee(ctx.tenantId, id);
    return reply.send(jsonSafe({ data: rows }));
  });

  app.get("/v1/hrms/deputations/:depId", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { depId } = depParam.parse(req.params);
    const dep = await mustDeputation(ctx.tenantId, depId);
    return reply.send(jsonSafe(dep));
  });

  // --- repatriate / cancel: restore parent posting -------------------------
  async function close(req: FastifyRequest, reply: FastifyReply, newStatus: "repatriated" | "cancelled") {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { depId } = depParam.parse(req.params);
    const body = z.object({
      repatriatedOn: z.string().optional(),
      note: z.string().max(2000).optional(),
    }).parse(req.body ?? {});
    const dep = await mustDeputation(ctx.tenantId, depId);
    if (dep.status !== "active") {
      throw new HttpError(409, "NOT_ACTIVE", `deputation is '${dep.status}', not active`);
    }
    const effectiveDate = body.repatriatedOn ?? new Date().toISOString().slice(0, 10);

    // Repatriate and cancel used to share the single op "deputation_routes__1",
    // and the queued payload ({ body, params, query }) is otherwise IDENTICAL
    // for both endpoints -- nothing in it says which action was requested. The
    // f3-consumer had no reliable way to pick the right terminal status, so it
    // was deliberately left throwing (see TODO(unresolved-f3-bug) there) rather
    // than risk writing "repatriated" for a cancel or vice versa. Giving each
    // endpoint its own op, following this file's existing per-route "__N"
    // convention (see "deputation_routes__0" above), removes the ambiguity at
    // the source instead of asking the consumer to recover intent it was never
    // given.
    const op = newStatus === "repatriated" ? "deputation_routes__1" : "deputation_routes__2";
    await publishF3Write(ctx, op, randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });

    return reply.send(jsonSafe({
      id: depId, employeeId: dep.employeeId, status: newStatus, effectiveDate,
    })) as any;
  }

  // --- PAY-PROFILES: deputation-order pay terms ------------------------------
  app.patch("/v1/hrms/deputations/:depId/pay-terms", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PAY_TERMS_ROLES);
    const { depId } = depParam.parse(req.params);
    const body = payTermsPatchSchema.parse(req.body);
    const dep = await mustDeputation(ctx.tenantId, depId);
    if (dep.status !== "active") {
      throw new HttpError(409, "NOT_ACTIVE", `deputation is '${dep.status}', not active`);
    }
    const cols = payTermsColumns(body);
    const termsError = mergedTermsError(dep, cols);
    if (termsError) throw new HttpError(422, termsError, `deputation pay terms incomplete: ${termsError}`);
    // Pay-affecting terms of a deputation that a live (active or pending) pay
    // profile references are frozen: the profile carries its own approved
    // copy, and a change must go through a new profile request (maker-checker).
    const money = moneyChanges(dep, cols);
    if (money.fields.length > 0 && await liveProfileReferencesDeputation(null, ctx.tenantId, depId)) {
      throw new HttpError(409, "PAY_TERMS_LOCKED_BY_PROFILE",
        `money terms (${money.fields.join(", ")}) are fixed by an active or pending pay profile; raise a new pay-profile request with the revised terms instead`);
    }
    const messageId = randomUUID();
    await queue.publish(COMMANDS.deputationPayTermsUpdate, {
      messageId, type: COMMANDS.deputationPayTermsUpdate,
      tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
      payload: { tenantId: ctx.tenantId, deputationId: depId, expectedVersion: dep.version, terms: body },
    });
    return reply.code(202).send({ id: depId, status: "accepted", correlationId: ctx.correlationId });
  });

  app.post("/v1/hrms/deputations/:depId/repatriate", (req, reply) => close(req, reply, "repatriated"));
  app.post("/v1/hrms/deputations/:depId/cancel", (req, reply) => close(req, reply, "cancelled"));

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      return reply.code(400).send({
        code: "VALIDATION_FAILED", message: "invalid request", correlationId,
        fieldErrors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
      });
    }
    if (err instanceof HttpError) return reply.code(err.status).send({ code: err.code, message: err.message, correlationId });
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId });
  });
}
