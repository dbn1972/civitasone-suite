import { randomUUID } from "node:crypto";
import { publishF3Write } from "../../shared/f3-publish.js";
/**
 * Interview CRUD (persisted in recruitment.hrms_interviews — migration 0008).
 * - POST  /v1/hrms/interviews                  schedule interview
 * - GET   /v1/hrms/interviews?jobOpeningId=X   list interviews
 * - PATCH /v1/hrms/interviews/:id/scorecard    submit scorecard
 *
 * P0-2: previously an in-memory array (lost on every restart). Now backed by
 * the real DB table.
 */
import type { FastifyInstance } from "fastify";
import { z, ZodError } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import * as repo from "./repo.js";
import { resolveDeptScope } from "./dept-scope.js";
import { checkScorecardSubmission } from "./interview-scorecard-guard.js";

const HR_ROLES = ["hr_admin", "hr_officer", "super_admin"];
const ALL_ROLES = [...HR_ROLES, "manager"];

// Route-level interview modes; mapped to the DB CHECK domain (in_person/video/telephonic).
const scheduleInterviewBody = z.object({
  jobOpeningId: z.string().uuid(),
  applicationId: z.string().uuid(),
  interviewerIds: z.array(z.string().uuid()).min(1),
  scheduledAt: z.string(), // ISO date-time
  // Upper bound added alongside the existing 15-min floor: unbounded duration let a
  // pathologically long interview slip past findOverlappingInterviews' SQL pre-filter
  // window (repo.ts) undetected. 480min/8h matches this codebase's existing convention
  // for a single scheduled slot (services/crm-service/src/modules/appointments/routes.ts).
  durationMinutes: z.number().int().min(15).max(480).default(60),
  mode: z.enum(["in_person", "video", "phone"]).default("video"),
  roundType: z.enum(["screening", "technical", "hr", "panel", "final", "group_discussion", "domain", "behavioural", "presentation", "final_selection"]).default("technical"),
  roundNumber: z.number().int().min(1).default(1),
  notes: z.string().optional(),
});

const scorecardBody = z.object({
  rating: z.number().int().min(1).max(5),
  strengths: z.string().optional(),
  weaknesses: z.string().optional(),
  recommendation: z.enum(["strong_hire", "hire", "no_hire", "strong_no_hire"]),
  comments: z.string().optional(),
});

const querySchema = z.object({
  jobOpeningId: z.string().uuid().optional(),
  applicationId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  // UAT S8: these were silently ignored.
  offset: z.coerce.number().int().min(0).default(0),
  status: z.string().min(1).max(24).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function interviewRoutes(app: FastifyInstance): Promise<void> {
  // Schedule interview
  app.post("/v1/hrms/interviews", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const body = scheduleInterviewBody.parse(req.body);

    // HIGH finding: department scoping. A department-scoped (non-tenant-wide)
    // caller may only schedule interviews for job openings in their own
    // department -- see dept-scope.ts.
    const deptScope = await resolveDeptScope(req, ctx);
    if (!deptScope.tenantWide) {
      const opening = await repo.findJobOpeningByTenant(body.jobOpeningId, ctx.tenantId);
      if (!opening || !deptScope.departmentId || opening.departmentId !== deptScope.departmentId) {
        throw new HttpError(404, "NOT_FOUND", "job opening not found"); // hide existence, same convention as requisition-routes.ts's assertCanView
      }
    }

    const when = new Date(body.scheduledAt);
    if (Number.isNaN(when.getTime())) throw new HttpError(400, "VALIDATION_FAILED", "scheduledAt must be an ISO date-time");
    // UAT S5: an interview cannot be scheduled in the past (one minute of clock skew tolerated).
    if (when.getTime() < Date.now() - 60_000) throw new HttpError(422, "INTERVIEW_IN_PAST", "scheduledAt must not be in the past");

    // UAT S2/S3: the opening, the application and every interviewer must exist in this tenant, and the
    // application must belong to the opening -- otherwise an orphan interview row was created (201).
    const openingRow = await repo.findJobOpeningByTenant(body.jobOpeningId, ctx.tenantId);
    if (!openingRow) throw new HttpError(404, "JOB_OPENING_NOT_FOUND", "job opening not found");
    const applicationRow = await repo.findApplicationById(body.applicationId, ctx.tenantId);
    if (!applicationRow) throw new HttpError(404, "APPLICATION_NOT_FOUND", "application not found");
    if (applicationRow.jobOpeningId !== body.jobOpeningId) {
      throw new HttpError(422, "APPLICATION_OPENING_MISMATCH", "the application belongs to a different job opening");
    }
    const knownInterviewers = await repo.findKnownInterviewerIds(ctx.tenantId, body.interviewerIds);
    const unknownInterviewers = body.interviewerIds.filter((i) => !knownInterviewers.has(i));
    if (unknownInterviewers.length > 0) {
      throw new HttpError(422, "INTERVIEWER_NOT_FOUND", `unknown interviewer(s): ${unknownInterviewers.join(", ")}`);
    }
    const scheduledDate = when.toISOString().slice(0, 10); // YYYY-MM-DD
    const scheduledTime = when.toISOString().slice(11, 16); // HH:MM

    // HIGH finding: interview double-booking was entirely unchecked -- no
    // query against existing interviews for the same interviewer(s) before
    // inserting. Synchronous pre-check here (fast HTTP feedback, mirrors the
    // routes.ts Bug-1 offer-eligibility precedent); f3-consumer.ts's
    // recruitment_interview_routes__0 case re-checks the same condition
    // atomically since this read-then-later-publish has its own race window
    // this alone can't close.
    const overlaps = await repo.findOverlappingInterviews(ctx.tenantId, body.interviewerIds, scheduledDate, scheduledTime, body.durationMinutes);
    if (overlaps.length > 0) {
      throw new HttpError(409, "INTERVIEWER_DOUBLE_BOOKED", `interviewer already has an overlapping interview scheduled at ${overlaps[0]!.scheduledDate} ${overlaps[0]!.scheduledTime}`);
    }

    const id = randomUUID();
    await publishF3Write(ctx, "recruitment_interview_routes__0", id, { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });

    return reply.code(201).send({ id, status: "scheduled", message: "interview scheduled" }) as any;
  });

  // List interviews (optionally filtered by jobOpeningId / applicationId)
  app.get("/v1/hrms/interviews", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const q = querySchema.parse(req.query);

    const filters: repo.InterviewFilters = {};
    if (q.jobOpeningId) filters.jobOpeningId = q.jobOpeningId;
    if (q.applicationId) filters.applicationId = q.applicationId;
    if (q.status) filters.status = q.status;
    if (q.date) filters.date = q.date;
    if (q.from) filters.from = q.from;
    if (q.to) filters.to = q.to;

    // HIGH finding: department scoping. A department-scoped caller only ever
    // sees interviews for job openings in their own department -- previously
    // any "manager" could pass any jobOpeningId (or none at all) and see
    // every department's interviews tenant-wide.
    const deptScope = await resolveDeptScope(req, ctx);
    if (!deptScope.tenantWide) {
      if (q.jobOpeningId) {
        const opening = await repo.findJobOpeningByTenant(q.jobOpeningId, ctx.tenantId);
        if (!opening || !deptScope.departmentId || opening.departmentId !== deptScope.departmentId) {
          return reply.send({ data: [], total: 0, limit: q.limit, offset: q.offset }); // scoped list: empty, not an error -- mirrors manager-employee-read-scope's "sees NOTHING" convention
        }
      } else if (q.applicationId) {
        const application = await repo.findApplicationById(q.applicationId, ctx.tenantId);
        const opening = application ? await repo.findJobOpeningByTenant(application.jobOpeningId, ctx.tenantId) : null;
        if (!opening || !deptScope.departmentId || opening.departmentId !== deptScope.departmentId) {
          return reply.send({ data: [], total: 0, limit: q.limit, offset: q.offset });
        }
      } else {
        filters.jobOpeningIdIn = deptScope.departmentId ? await repo.listJobOpeningIdsByDepartment(ctx.tenantId, deptScope.departmentId) : [];
      }
    }

    const [results, total] = await Promise.all([repo.listInterviews(ctx.tenantId, filters, q.limit, q.offset), repo.countInterviews(ctx.tenantId, filters)]);
    return reply.send({ data: results, total, limit: q.limit, offset: q.offset });
  });

  // Submit scorecard
  app.patch("/v1/hrms/interviews/:id/scorecard", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const { id } = req.params as { id: string };
    const body = scorecardBody.parse(req.body);

    const interview = await repo.findInterviewById(id, ctx.tenantId);
    if (!interview) throw new HttpError(404, "NOT_FOUND", "interview not found");

    // HIGH finding: department scoping, same as schedule/list above.
    const deptScope = await resolveDeptScope(req, ctx);
    if (!deptScope.tenantWide) {
      const opening = await repo.findJobOpeningByTenant(interview.jobOpeningId, ctx.tenantId);
      if (!opening || !deptScope.departmentId || opening.departmentId !== deptScope.departmentId) {
        throw new HttpError(404, "NOT_FOUND", "interview not found");
      }
    }

    // Panel-only (403), not before the interview (422), immutable once submitted (409).
    const refusal = checkScorecardSubmission(interview, ctx.actorId, Date.now());
    if (refusal) throw new HttpError(refusal.status, refusal.code, refusal.message);

    await publishF3Write(ctx, "recruitment_interview_routes__1", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });

    return reply.send({ id, status: "completed", message: "scorecard submitted" }) as any;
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
