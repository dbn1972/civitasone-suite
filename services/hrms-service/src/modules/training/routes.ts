import { sendAccepted } from "@civitasone/schemas/validate";
import { acceptedResponseSchema, listQuerySchema } from "@civitasone/schemas/common";
import { TrainingProgramSummaryListSchema } from "@civitasone/schemas/web";
import { sendValidated } from "@civitasone/schemas/validate";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { ZodError, z } from "zod";
import type { RequestContext } from "@civitasone/types";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { createTrainingBody, createNominationBody, completeNominationBody, myNominationsQuery } from "./validators.js";
import * as commands from "./commands.js";
import * as queries from "./queries.js";
import * as repo from "./repo.js";
import { COMPLETABLE_NOMINATION_STATUSES } from "./repo.js";
import { and, eq, inArray } from "drizzle-orm";
import { hrmsTrainings, type NominationRow } from "./schema.js";
import { scopedRead } from "../../shared/db.js";
import { hrmsEmployees, hrmsDepartments } from "../employee/schema.js";
import { resolveEmployeeForActor } from "../employee/actor-link.js";
import { canReadEmployeeRecord } from "../../shared/self-scope.js";

const HR_ROLES  = ["hr_admin", "hr_officer", "super_admin"];
const ALL_ROLES = [...HR_ROLES, "manager", "employee"];

/**
 * IDOR fix (audit): GET /v1/hrms/nominations took a client-supplied
 * employeeId with no check against the caller's identity, despite the
 * comment below claiming "an employee's own nominations" -- and
 * hrms_nominations.employeeId is an hrms_employees.id (schema.ts), NOT
 * ctx.actorId (a different id space -- see employee/actor-link.ts). A bare
 * "employee" caller is forced onto their OWN linked hrms_employees record
 * (resolveEmployeeForActor: userRef + email-fallback) regardless of what
 * they requested. HR passes the requested id through unchanged; a manager
 * is limited to self + direct reports (owner decision 2, 2026-10-14; 403
 * otherwise). Returns null
 * when a bare-employee caller has no resolvable employee link -- callers
 * MUST treat that as "nothing to show" (fails CLOSED).
 */
async function resolveOwnEmployeeIdIfBareEmployee(
  ctx: RequestContext, req: FastifyRequest, requested: string,
): Promise<string | null> {
  if (HR_ROLES.some((r) => ctx.roles.includes(r))) return requested;
  // Owner decision 2 (2026-10-14): a manager sees their own and direct
  // reports' nominations only (403 otherwise).
  if (ctx.roles.includes("manager") && !(await canReadEmployeeRecord(ctx, requested))) {
    throw new HttpError(403, "FORBIDDEN", "you may only view nominations of yourself or your direct reports");
  }
  if (ctx.roles.includes("manager")) return requested;
  const actorEmp = await resolveEmployeeForActor(ctx.tenantId, ctx.actorId);
  return actorEmp ? actorEmp.id : null;
}

/**
 * Write-side self-scoping for POST /v1/hrms/nominations (audit): any non-HR
 * caller (employee OR manager) can only create a nomination record for
 * THEMSELVES, regardless of the employeeId they submit -- unlike the read
 * above, a manager submitting an arbitrary colleague's id here would
 * fabricate a training-nomination record under someone else's identity, so
 * this is scoped to non-HR rather than bare-employee-only. HR remains
 * unrestricted (nominating on behalf of anyone is the intended HR
 * workflow). Returns null when a non-HR caller has no resolvable employee
 * link -- callers MUST reject the write rather than falling through.
 */
async function resolveOwnEmployeeIdIfNonHr(
  ctx: RequestContext, req: FastifyRequest, requested: string,
): Promise<string | null> {
  if (HR_ROLES.some((r) => ctx.roles.includes(r))) return requested;
  const actorEmp = await resolveEmployeeForActor(ctx.tenantId, ctx.actorId);
  return actorEmp ? actorEmp.id : null;
}

/**
 * GAP-HR-TRAINING-NOMINATIONS-03: resolve each distinct `nominatedBy` actor
 * id to a display name, reusing the same actor->employee resolver every
 * self-service route already relies on (rather than inventing a second
 * "user directory" lookup) -- an actorId with no linked employee record
 * (e.g. a since-removed account) resolves to null, never the raw id.
 */
async function resolveNominatorNames(tenantId: string, actorIds: string[]): Promise<Map<string, string>> {
  const distinct = [...new Set(actorIds)];
  const resolved = await Promise.all(
    distinct.map(async (actorId) => [actorId, await resolveEmployeeForActor(tenantId, actorId)] as const),
  );
  const map = new Map<string, string>();
  for (const [actorId, emp] of resolved) {
    if (emp?.fullName) map.set(actorId, emp.fullName);
  }
  return map;
}

export interface NominationAdminRow {
  id: string;
  trainingId: string;
  employee: string;
  department: string;
  program: string;
  nominatedBy: string;
  nominationDate: string;
  programDate: string;
  status: string;
}

/**
 * Pure projection, exported specifically so GAP-HR-TRAINING-NOMINATIONS-02/
 * 03's row shape is unit-tested directly rather than only indirectly via a
 * full route/DB integration test -- see rti/routes.test.ts's own doc
 * comment for the established rationale this mirrors.
 */
export function projectNominationAdminRow(
  n: NominationRow,
  trainingMap: Map<string, { title: string; fromDate: string }>,
  employeeMap: Map<string, { fullName: string; departmentId: string }>,
  deptMap: Map<string, { name: string }>,
  nominatorNames: Map<string, string>,
): NominationAdminRow {
  const emp = employeeMap.get(n.employeeId);
  const dept = emp ? deptMap.get(emp.departmentId) : undefined;
  const training = trainingMap.get(n.trainingId);
  return {
    id: n.id,
    // GAP-HR-TRAINING-NOMINATIONS-02: the admin actions (approve/reject/
    // complete) all need the training id -- approve in particular needs
    // it to look up that programme's sessions.
    trainingId: n.trainingId,
    employee: emp?.fullName ?? "—",
    department: dept?.name ?? "—",
    program: training?.title ?? "—",
    // GAP-HR-TRAINING-NOMINATIONS-03: a resolved person name, never the
    // raw actor id; "—" only when genuinely unresolvable.
    nominatedBy: (n.nominatedBy && nominatorNames.get(n.nominatedBy)) || "—",
    nominationDate: n.createdAt.toISOString().slice(0, 10),
    programDate: training?.fromDate ?? "—",
    status: n.status,
  };
}

export interface FeedbackAdminRow {
  id: string;
  employee: string;
  program: string;
  score: number | null;
  submittedOn: string;
}

/** Pure projection -- see projectNominationAdminRow's doc comment. */
export function projectFeedbackRow(
  n: NominationRow,
  trainingMap: Map<string, { title: string }>,
  employeeMap: Map<string, { fullName: string }>,
): FeedbackAdminRow {
  return {
    id: n.id,
    employee: employeeMap.get(n.employeeId)?.fullName ?? "—",
    program: trainingMap.get(n.trainingId)?.title ?? "—",
    // GAP-HR-TRAINING-FEEDBACK-02: a real number|null -- never the string
    // "—" a client-side `parseFloat(...) || 0` used to silently coerce to
    // a fabricated zero. null means "not yet assessed".
    score: n.score ?? null,
    submittedOn: (n.completedDate ?? n.updatedAt.toISOString()).slice(0, 10),
  };
}

export async function trainingRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/hrms/training-programs", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const q = listQuerySchema.parse(req.query);
    // GAP-LEARNING-CALENDAR-06: optional date-range filter so the calendar can
    // request a bounded window (e.g. the current FY) rather than always
    // pulling the full tenant list. Parsed with a local schema to avoid
    // changing the shared @civitasone/schemas listQuerySchema.
    const win = z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to:   z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).parse(req.query);
    const window = (win.from || win.to) ? win : undefined;
    sendValidated(reply, TrainingProgramSummaryListSchema, await queries.listTrainingPrograms(ctx.tenantId, q.limit, window));
  });

  app.post("/v1/hrms/trainings", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const body = createTrainingBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.createTraining(ctx, body));
  });

  // SVC-121/122 -- an employee's own nominations with approval state + linked
  // training/session. Tenant-scoped + RLS-safe (read runs inside scopedRead).
  app.get("/v1/hrms/nominations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const q = myNominationsQuery.parse(req.query);
    const employeeId = await resolveOwnEmployeeIdIfBareEmployee(ctx, req, q.employeeId);
    if (employeeId === null) return reply.send([]);
    return reply.send(await queries.listMyNominations(ctx.tenantId, employeeId, q.limit));
  });

  app.post("/v1/hrms/nominations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const body = createNominationBody.parse(req.body);
    const employeeId = await resolveOwnEmployeeIdIfNonHr(ctx, req, body.employeeId);
    if (employeeId === null) {
      throw new HttpError(403, "NO_EMPLOYEE_LINK", "no linked employee record for this actor");
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.createNomination(ctx, { ...body, employeeId }));
  });

  // LMS completion: record completion + feed the service book / competency record.
  app.post("/v1/hrms/nominations/:id/complete", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = completeNominationBody.parse(req.body);
    const nom = await repo.getNomination(ctx.tenantId, id);
    if (!nom) throw new HttpError(404, "NOT_FOUND", "nomination not found");
    if (nom.status === "completed") throw new HttpError(409, "ALREADY_COMPLETED", "nomination already completed");
    // State guard: completion is only reachable from an APPROVED (or attended)
    // nomination. A "nominated" row has not passed approval + maker-checker
    // (POST /nominations/:id/approve); waitlisted/rejected/cancelled never
    // complete. Same allow-list as repo.completeNomination's WHERE clause.
    if (!(COMPLETABLE_NOMINATION_STATUSES as readonly string[]).includes(nom.status)) {
      throw new HttpError(409, "INVALID_STATE", "only an approved nomination can be completed");
    }
    const training = await repo.getTraining(ctx.tenantId, nom.trainingId);
    // exactOptionalPropertyTypes: omit score/certificateRef when absent
    return sendAccepted(reply, acceptedResponseSchema, await commands.completeNomination(ctx, id, {
      completedDate: body.completedDate,
      result: body.result,
      trainingTitle: training?.title ?? null,
      ...(body.score !== undefined ? { score: body.score } : {}),
      ...(body.certificateRef !== undefined ? { certificateRef: body.certificateRef } : {}),
    }));
  });

  // HR admin: all nominations for the tenant, joined with training programs and employees
  app.get("/v1/hrms/training/nominations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);

    const [nominations, total] = await Promise.all([
      repo.listNominationsForAdmin(ctx.tenantId),
      // GAP-HR-TRAINING-NOMINATIONS-04: a genuine COUNT(*), not the length of
      // the (LIMIT 500) rows array -- the old `total: data.length` was always
      // identical to the capped row count, so a truncated list silently
      // reported its own cap as "the total" instead of the real count.
      repo.countNominationsForAdmin(ctx.tenantId),
    ]);
    if (nominations.length === 0) return reply.send({ data: [], total: 0, truncated: false });

    const trainingIds = [...new Set(nominations.map((n) => n.trainingId))];
    const employeeIds = [...new Set(nominations.map((n) => n.employeeId))];
    const nominatorIds = nominations.map((n) => n.nominatedBy).filter((id): id is string => !!id);

    const [trainings, employees, nominatorNames] = await Promise.all([
      scopedRead((tx) => tx
        .select({ id: hrmsTrainings.id, title: hrmsTrainings.title, fromDate: hrmsTrainings.fromDate })
        .from(hrmsTrainings)
        .where(and(eq(hrmsTrainings.tenantId, ctx.tenantId), inArray(hrmsTrainings.id, trainingIds)))),
      scopedRead((tx) => tx
        .select({ id: hrmsEmployees.id, fullName: hrmsEmployees.fullName, departmentId: hrmsEmployees.departmentId })
        .from(hrmsEmployees)
        .where(and(eq(hrmsEmployees.tenantId, ctx.tenantId), inArray(hrmsEmployees.id, employeeIds)))),
      resolveNominatorNames(ctx.tenantId, nominatorIds),
    ]);

    const deptIds = [...new Set(employees.map((e) => e.departmentId))];
    const departments = deptIds.length > 0
      ? await scopedRead((tx) => tx
          .select({ id: hrmsDepartments.id, name: hrmsDepartments.name })
          .from(hrmsDepartments)
          .where(and(eq(hrmsDepartments.tenantId, ctx.tenantId), inArray(hrmsDepartments.id, deptIds))))
      : [];

    const trainingMap = new Map(trainings.map((t) => [t.id, t]));
    const employeeMap = new Map(employees.map((e) => [e.id, e]));
    const deptMap = new Map(departments.map((d) => [d.id, d]));

    const data = nominations.map((n) => projectNominationAdminRow(n, trainingMap, employeeMap, deptMap, nominatorNames));

    return reply.send({ data, total, truncated: nominations.length === 500 });
  });

  // HR admin: completed nominations shaped as post-training feedback records
  app.get("/v1/hrms/training/feedback", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);

    const [nominations, total] = await Promise.all([
      repo.listCompletedNominationsForAdmin(ctx.tenantId),
      // GAP-HR-TRAINING-FEEDBACK-04: a genuine COUNT(*), not data.length (which
      // equals the LIMIT 500 cap and made the page's "latest 500 of N" read 500).
      repo.countCompletedNominationsForAdmin(ctx.tenantId),
    ]);
    if (nominations.length === 0) return reply.send({ data: [], total: 0, truncated: false });

    const trainingIds = [...new Set(nominations.map((n) => n.trainingId))];
    const employeeIds = [...new Set(nominations.map((n) => n.employeeId))];

    const [trainings, employees] = await Promise.all([
      scopedRead((tx) => tx
        .select({ id: hrmsTrainings.id, title: hrmsTrainings.title })
        .from(hrmsTrainings)
        .where(and(eq(hrmsTrainings.tenantId, ctx.tenantId), inArray(hrmsTrainings.id, trainingIds)))),
      scopedRead((tx) => tx
        .select({ id: hrmsEmployees.id, fullName: hrmsEmployees.fullName })
        .from(hrmsEmployees)
        .where(and(eq(hrmsEmployees.tenantId, ctx.tenantId), inArray(hrmsEmployees.id, employeeIds)))),
    ]);

    const trainingMap = new Map(trainings.map((t) => [t.id, t]));
    const employeeMap = new Map(employees.map((e) => [e.id, e]));

    const data = nominations.map((n) => projectFeedbackRow(n, trainingMap, employeeMap));

    // `truncated` is "there are more than we are showing", so exactly 500 rows is not truncated.
    return reply.send({ data, total: Math.max(total, data.length), truncated: total > data.length });
  });

  app.setErrorHandler(errorHandler);
}

function errorHandler(err: unknown, req: any, reply: any): void {
  const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
  if (err instanceof ZodError) {
    void reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId, retryable: false, fieldErrors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })) });
    return;
  }
  if (err instanceof HttpError) {
    void reply.code(err.status).send({ code: err.code, message: err.message, correlationId, retryable: false });
    return;
  }
  req.log.error({ err }, "unhandled error");
  void reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
}
