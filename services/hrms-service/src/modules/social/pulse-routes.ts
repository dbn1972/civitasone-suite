import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { z, ZodError } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { STAFF_ROLES } from "../../shared/roles.js";
import { sqlPool as sqlClient, sqlClient as rawSqlClient } from "../../shared/db.js";
import { withRawTenantGuc } from "@civitasone/db";
import { goalHealth, statusAfterCheckin } from "./goal-health.js";
import { resolveEmployeeForActor } from "../employee/actor-link.js";

/**
 * Pulse Surveys — quick anonymous engagement check-ins.
 * Goals / OKR — personal and team goal tracking with check-ins.
 * Leaderboard — gamified recognition with points and ranks.
 */

// Audit: this file called requireRole nowhere at all, despite the create-survey
// comment below claiming "(HR admin)" -- any authenticated tenant user could
// create org-wide surveys or read a supposedly-anonymous survey's results.
// Scoped narrowly to the specific routes the audit flagged (create survey,
// survey results, goal check-ins list); the rest of this file's routes are
// unchanged and out of scope for this fix.
const HR_ROLES  = ["hr_admin", "hr_officer", "super_admin"];
const ALL_ROLES = [...HR_ROLES, "manager", "employee"];

/**
 * Audit: hrms.leaderboard_points is FORCE ROW LEVEL SECURITY (tenant_isolation_policy).
 * Plain sqlClient.query() (== sqlPool, see shared/db.ts) runs on a pooled
 * connection with no app.tenant_id GUC set, so under hrms_svc (NOBYPASSRLS) the
 * policy fails CLOSED -- confirmed live: a real seeded points row for the
 * requesting actor came back empty with a 200, no error. Same bug, same fix as
 * social/routes.ts's identical withTenantGuc (see that file's header for the
 * full story); this module never received it. Scoped to the two leaderboard
 * handlers this change's fix depends on actually returning real rows -- the
 * pulse-survey/goals/assistant handlers below share the same gap and are
 * flagged separately as a follow-up, not fixed here.
 *
 * Follow-up: pulse_surveys, pulse_responses, goals, goal_checkins are all
 * FORCE ROW LEVEL SECURITY too (confirmed against the live dev DB), including
 * the leaderboard_points writes below the two already-fixed leaderboard GET
 * handlers (award-on-respond, award-on-completion) that this file's own
 * earlier fix missed. All wrapped the same way now (verified end-to-end with
 * real seeded data). The leave-balance and next-holiday branches of the
 * /assistant handler are NOT touched: hrms.leave_allocations and hrms.holidays
 * do not exist under any schema in this service (confirmed against the live
 * dev DB) -- a separate, pre-existing, always-500s-or-never-shipped bug, not
 * the RLS gap this fix targets.
 *
 * The manager_info branch's two employee.hrms_employees reads are ALSO now
 * wrapped (the GUC gap there is real too), but that alone does not make the
 * branch work end-to-end: its query references e1.user_id, e1.reporting_to,
 * and first_name/last_name/designation/phone, none of which exist on the
 * real table (confirmed live -- see ai-ml/nlu-chatbot.ts's header for the
 * identical defect and full column-by-column detail: real columns are
 * user_ref, five different manager-relationship columns with no single
 * "reporting_to" among them, full_name as one field, and mobile not phone).
 * Left the query text as-is and applied only the GUC wrap; flagged in full
 * in the PR description, not fixed here -- picking one of the five manager
 * columns without product input would be a guess.
 */
function withTenantGuc<T>(
  tenantId: string,
  fn: (pool: {
    query<R = any>(text: string, params?: readonly unknown[]): Promise<{ rows: R[]; rowCount: number }>;
  }) => Promise<T>,
): Promise<T> {
  return withRawTenantGuc(rawSqlClient, tenantId, async (tx) => {
    const pool = {
      async query<R = any>(text: string, params: readonly unknown[] = []): Promise<{ rows: R[]; rowCount: number }> {
        const result = await tx.unsafe(text, params as unknown as never[]);
        const rows = result as unknown as R[];
        const rowCount = (result as unknown as { count?: number }).count ?? rows.length;
        return { rows, rowCount };
      },
    };
    return fn(pool);
  });
}

const pulseCreateSchema = z.object({
  question: z.string().min(5).max(300),
  category: z.enum(["engagement", "culture", "workload", "growth", "wellbeing"]).optional(),
  anonymous: z.boolean().optional(),
  expiresAt: z.string().datetime().optional(),
});

const pulseRespondSchema = z.object({
  score: z.number().int().min(1).max(5),
  comment: z.string().max(500).optional(),
});

const goalCreateSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().max(1000).optional(),
  category: z.enum(["individual", "team", "organization"]).optional(),
  keyResults: z.array(z.object({
    title: z.string(),
    targetValue: z.number(),
    currentValue: z.number().optional(),
    unit: z.string().optional(),
  })).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  period: z.string().max(20).optional(),
  parentGoalId: z.string().uuid().optional(),
  // Assign the goal to a named employee (HR / manager). Omitted = own goal (actor).
  employeeId: z.string().uuid().optional(),
});

// Same role split as the sibling development-plans routes (performance-dev-routes.ts):
// HR/manager may assign goals to a named employee; only HR may read another employee's.
const GOAL_HR_ROLES = ["hr_admin", "super_admin", "hr_officer"];
const GOAL_MGR_ROLES = [...GOAL_HR_ROLES, "manager", "dept_head"];
const hasRole = (ctx: { roles: string[] }, allowed: string[]): boolean => ctx.roles.some((r) => allowed.includes(r));

/**
 * Goals are keyed by hrms_employees.id (HR assigns by employee id). Resolve the
 * caller to their employee id via the shared actor->employee lookup. `ids` also
 * carries the raw actorId so legacy self-created rows (stored under the
 * Keycloak sub before this fix) stay visible to their creator. An actor with no
 * employee record falls back to actorId alone.
 */
async function resolveGoalOwner(ctx: { tenantId: string; actorId: string }): Promise<{ primary: string; ids: string[] }> {
  const emp = await resolveEmployeeForActor(ctx.tenantId, ctx.actorId);
  const primary = emp?.id ?? ctx.actorId;
  return { primary, ids: primary === ctx.actorId ? [primary] : [primary, ctx.actorId] };
}

const goalCheckinSchema = z.object({
  progress: z.number().int().min(0).max(100),
  note: z.string().max(500).optional(),
});

export async function pulseGoalsRoutes(app: FastifyInstance): Promise<void> {

  // ═══════════════════════════════════════════════════════════════════════════
  // PULSE SURVEYS
  // ═══════════════════════════════════════════════════════════════════════════

  /** POST /v1/hrms/pulse-surveys — create a pulse survey (HR admin) */
  app.post("/v1/hrms/pulse-surveys", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const body = pulseCreateSchema.parse(req.body);
    const id = randomUUID();

    await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `INSERT INTO hrms.pulse_surveys (id, tenant_id, question, category, anonymous, created_by, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)`,
      [id, ctx.tenantId, body.question, body.category ?? "engagement", body.anonymous ?? true, ctx.actorId, body.expiresAt ?? null],
    ));

    return reply.code(201).send({ id, status: "created" });
  });

  /** GET /v1/hrms/pulse-surveys — list active surveys for current employee */
  app.get("/v1/hrms/pulse-surveys", async (req, reply) => {
    const ctx = resolveContext(req);

    requireRole(ctx, STAFF_ROLES);

    const rows = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT s.id, s.question, s.category, s.anonymous, s.created_at,
              (SELECT COUNT(*) FROM hrms.pulse_responses r WHERE r.survey_id = s.id) AS response_count,
              EXISTS(SELECT 1 FROM hrms.pulse_responses r WHERE r.survey_id = s.id AND r.respondent_id = $2) AS already_responded
       FROM hrms.pulse_surveys s
       WHERE s.tenant_id = $1 AND s.is_active = true AND (s.expires_at IS NULL OR s.expires_at > NOW())
       ORDER BY s.created_at DESC LIMIT 20`,
      [ctx.tenantId, ctx.actorId],
    ));

    return reply.send({ data: rows.rows });
  });

  /** POST /v1/hrms/pulse-surveys/:id/respond — submit pulse response */
  app.post("/v1/hrms/pulse-surveys/:id/respond", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, STAFF_ROLES);
    const { id } = req.params as { id: string };
    const body = pulseRespondSchema.parse(req.body);

    // Check survey exists and is active
    const survey = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT id FROM hrms.pulse_surveys WHERE id = $1 AND tenant_id = $2 AND is_active = true`,
      [id, ctx.tenantId],
    ));
    if (survey.rowCount === 0) throw new HttpError(404, "NOT_FOUND", "Survey not found");

    // Upsert response (one per person)
    await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `INSERT INTO hrms.pulse_responses (tenant_id, survey_id, respondent_id, score, comment, responded_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (survey_id, respondent_id) DO UPDATE SET score = $4, comment = $5, responded_at = NOW()`,
      [ctx.tenantId, id, ctx.actorId, body.score, body.comment ?? null],
    ));

    // Award leaderboard points for responding
    await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `INSERT INTO hrms.leaderboard_points (tenant_id, employee_id, points, reason, source_id, awarded_at)
       VALUES ($1, $2, 5, 'survey_responded', $3, NOW())`,
      [ctx.tenantId, ctx.actorId, id],
    ));

    return reply.send({ status: "submitted" });
  });

  /**
   * GET /v1/hrms/pulse-surveys/:id/results — survey results (aggregated).
   * Audit: previously ungated, risking de-anonymization of a supposedly
   * -anonymous survey in a small response pool (any authenticated user
   * could pull the raw score distribution). HR/admin only.
   */
  app.get("/v1/hrms/pulse-surveys/:id/results", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    const stats = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT COUNT(*) AS total, AVG(score)::numeric(3,1) AS avg_score,
              COUNT(CASE WHEN score >= 4 THEN 1 END) AS positive,
              COUNT(CASE WHEN score <= 2 THEN 1 END) AS negative
       FROM hrms.pulse_responses WHERE survey_id = $1 AND tenant_id = $2`,
      [id, ctx.tenantId],
    ));

    const distribution = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT score, COUNT(*) AS count FROM hrms.pulse_responses
       WHERE survey_id = $1 AND tenant_id = $2 GROUP BY score ORDER BY score`,
      [id, ctx.tenantId],
    ));

    return reply.send({
      surveyId: id,
      total: Number(stats.rows[0]?.total ?? 0),
      avgScore: Number(stats.rows[0]?.avg_score ?? 0),
      positive: Number(stats.rows[0]?.positive ?? 0),
      negative: Number(stats.rows[0]?.negative ?? 0),
      distribution: distribution.rows,
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // GOALS / OKR
  // ═══════════════════════════════════════════════════════════════════════════

  /** POST /v1/hrms/goals — create a goal */
  app.post("/v1/hrms/goals", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, STAFF_ROLES);
    const body = goalCreateSchema.parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    const self = await resolveGoalOwner(ctx);
    const ownerId = body.employeeId ?? self.primary;
    if (!self.ids.includes(ownerId)) {
      if (!hasRole(ctx, GOAL_MGR_ROLES)) throw new HttpError(403, "FORBIDDEN", "Only HR or a manager can assign a goal to another employee");
      const emp = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
        "SELECT 1 FROM employee.hrms_employees WHERE id = $1 AND tenant_id = $2", [ownerId, ctx.tenantId]));
      if (emp.rowCount === 0) throw new HttpError(404, "NOT_FOUND", "Employee not found");
    }

    await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `INSERT INTO hrms.goals (id, tenant_id, employee_id, title, description, category, key_results, due_date, period, parent_goal_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
      [id, ctx.tenantId, ownerId, body.title, body.description ?? "", body.category ?? "individual",
       JSON.stringify(body.keyResults ?? []), body.dueDate ?? null, body.period ?? null, body.parentGoalId ?? null, now],
    ));

    return reply.code(201).send({ id, status: "created" });
  });

  /** GET /v1/hrms/goals — list my goals, or ?employeeId= (HR only) */
  app.get("/v1/hrms/goals", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, STAFF_ROLES);
    const status = (req.query as any)?.status ?? "active";
    const { employeeId } = z.object({ employeeId: z.string().uuid().optional() }).parse(req.query ?? {});
    const self = await resolveGoalOwner(ctx);
    const targetIds = employeeId && !self.ids.includes(employeeId) ? [employeeId] : self.ids;
    if (employeeId && !self.ids.includes(employeeId) && !hasRole(ctx, GOAL_HR_ROLES))
      throw new HttpError(403, "FORBIDDEN", "Cannot view another employee's goals");

    const rows = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT id, title, description, category, key_results, progress, status, due_date, period, created_at, updated_at
       FROM hrms.goals
       WHERE tenant_id = $1 AND employee_id = ANY($2::uuid[]) AND ($3 = 'all' OR status = $3)
       ORDER BY created_at DESC`,
      [ctx.tenantId, targetIds, status],
    ));

    const todayIso = new Date().toISOString().slice(0, 10);
    return reply.send({
      data: rows.rows.map((r: any) => ({
        ...r,
        keyResults: r.key_results,
        dueDate: r.due_date,
        // GAP-HR-GOALS-04: derived from progress vs time to the due date (see goal-health.ts).
        health: goalHealth({ status: r.status, progress: r.progress, createdAt: r.created_at, dueDate: r.due_date }, todayIso),
      })),
    });
  });

  /** POST /v1/hrms/goals/:id/checkin — log progress check-in */
  app.post("/v1/hrms/goals/:id/checkin", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, STAFF_ROLES);
    const { id } = req.params as { id: string };
    const body = goalCheckinSchema.parse(req.body);

    // Verify ownership (employee id, or legacy actorId-keyed rows)
    const self = await resolveGoalOwner(ctx);
    const goal = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT id, status, created_at, due_date FROM hrms.goals WHERE id = $1 AND tenant_id = $2 AND employee_id = ANY($3::uuid[])`,
      [id, ctx.tenantId, self.ids],
    ));
    if (goal.rowCount === 0) throw new HttpError(404, "NOT_FOUND", "Goal not found");

    // Insert check-in
    await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `INSERT INTO hrms.goal_checkins (goal_id, tenant_id, employee_id, progress, note, created_at)
       VALUES ($1, $2, $3, $4, $5, NOW())`,
      [id, ctx.tenantId, self.primary, body.progress, body.note ?? ""],
    ));

    // Update goal progress
    // GAP-HR-GOALS-04: a manually set at_risk/behind/on_track survives a check-in.
    const newStatus = statusAfterCheckin((goal.rows[0] as { status: string }).status, body.progress);
    await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `UPDATE hrms.goals SET progress = $1, status = $2, updated_at = NOW() WHERE id = $3`,
      [body.progress, newStatus, id],
    ));

    // Award points for completion
    if (body.progress >= 100) {
      await withTenantGuc(ctx.tenantId, (pool) => pool.query(
        `INSERT INTO hrms.leaderboard_points (tenant_id, employee_id, points, reason, source_id, awarded_at)
         VALUES ($1, $2, 50, 'goal_completed', $3, NOW())`,
        [ctx.tenantId, ctx.actorId, id],
      ));
    }

    // GAP-HR-GOALS-04: hand the caller the post-write truth. The card used to
    // guess "active" (= On Track) after a check-in even when the goal was
    // actually behind schedule, because the response carried nothing but the
    // progress it had just been given. `goalStatus` is the stored status;
    // `health` is the same derived value GET /v1/hrms/goals reports for the
    // goal now, so the in-session badge and the refreshed list can never
    // disagree.
    const goalRow = goal.rows[0] as { created_at: string | Date; due_date: string | Date | null };
    const health = goalHealth(
      { status: newStatus, progress: body.progress, createdAt: goalRow.created_at, dueDate: goalRow.due_date },
      new Date().toISOString().slice(0, 10),
    );
    return reply.send({ status: "checked_in", progress: body.progress, goalStatus: newStatus, health });
  });

  /**
   * GET /v1/hrms/goals/:id/checkins — list check-in history.
   * Audit: no requireRole call at all, and no ownership filter beyond
   * WHERE goal_id/tenant_id -- any authenticated tenant user could read any
   * employee's goal check-in notes/progress by UUID. Goals are keyed by
   * hrms_employees.id (HR-assigned) with legacy self-created rows under the
   * actorId, so ownership matches either via resolveGoalOwner (same as the
   * POST .../checkin check above).
   */
  app.get("/v1/hrms/goals/:id/checkins", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    const self = await resolveGoalOwner(ctx);
    const goal = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT id FROM hrms.goals WHERE id = $1 AND tenant_id = $2 AND employee_id = ANY($3::uuid[])`,
      [id, ctx.tenantId, self.ids],
    ));
    if (goal.rowCount === 0) throw new HttpError(404, "NOT_FOUND", "Goal not found");

    const rows = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT id, progress, note, created_at FROM hrms.goal_checkins
       WHERE goal_id = $1 AND tenant_id = $2 ORDER BY created_at DESC`,
      [id, ctx.tenantId],
    ));

    return reply.send({ data: rows.rows });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // GAMIFIED LEADERBOARD
  // ═══════════════════════════════════════════════════════════════════════════

  /** GET /v1/hrms/leaderboard — ranked employees by recognition points */
  app.get("/v1/hrms/leaderboard", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, STAFF_ROLES);
    const period = (req.query as any)?.period ?? "month"; // month, quarter, year, all

    let dateFilter = "";
    if (period === "month") dateFilter = "AND lp.awarded_at > NOW() - INTERVAL '30 days'";
    else if (period === "quarter") dateFilter = "AND lp.awarded_at > NOW() - INTERVAL '90 days'";
    else if (period === "year") dateFilter = "AND lp.awarded_at > NOW() - INTERVAL '365 days'";

    // Audit: this query 500'd for every role/tenant -- it selected
    // e.first_name/e.last_name (employee.hrms_employees only has full_name)
    // and filtered on status = 'active', which was never a legal value (see
    // migrations/0025_employee_status_contract.sql: the legacy synthetic
    // "active" was normalised to the real serving status "confirmed" cluster-
    // wide). department/designation are FK columns (department_id/
    // designation_id) on hrms_employees, not text, so those need a join to
    // their lookup tables; there is no per-employee photo column at all
    // (confirmed against the live schema), so it is dropped rather than
    // guessed at.
    const rows = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT e.id, e.full_name, d.name AS department, ds.name AS designation,
              COALESCE(SUM(lp.points), 0)::int AS total_points
       FROM employee.hrms_employees e
       LEFT JOIN employee.hrms_departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
       LEFT JOIN employee.hrms_designations ds ON ds.id = e.designation_id AND ds.tenant_id = e.tenant_id
       LEFT JOIN hrms.leaderboard_points lp ON lp.employee_id = e.id AND lp.tenant_id = e.tenant_id ${dateFilter}
       WHERE e.tenant_id = $1 AND e.status = 'confirmed'
       GROUP BY e.id, e.full_name, d.name, ds.name
       HAVING COALESCE(SUM(lp.points), 0) > 0
       ORDER BY total_points DESC
       LIMIT 50`,
      [ctx.tenantId],
    ));

    const leaderboard = rows.rows.map((r: any, idx: number) => ({
      rank: idx + 1,
      id: r.id,
      name: r.full_name,
      department: r.department,
      designation: r.designation,
      totalPoints: r.total_points,
      badge: getBadge(r.total_points),
    }));

    // Get my rank
    // Audit: pre-existing bug, unmasked by the column fix above -- dateFilter
    // is shared with the first query and references the "lp" alias that
    // query's JOIN gives hrms.leaderboard_points, but this query never
    // aliased the table at all ("missing FROM-clause entry for table lp").
    // Previously invisible: the first query 500'd before execution ever
    // reached this one.
    const myPoints = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT COALESCE(SUM(points), 0)::int AS total FROM hrms.leaderboard_points lp
       WHERE lp.tenant_id = $1 AND lp.employee_id = $2 ${dateFilter}`,
      [ctx.tenantId, ctx.actorId],
    ));

    return reply.send({
      data: leaderboard,
      myPoints: myPoints.rows[0]?.total ?? 0,
      period,
    });
  });

  /** GET /v1/hrms/leaderboard/my-points — my points breakdown */
  app.get("/v1/hrms/leaderboard/my-points", async (req, reply) => {
    const ctx = resolveContext(req);

    requireRole(ctx, STAFF_ROLES);

    const breakdown = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT reason, SUM(points)::int AS total, COUNT(*)::int AS count
       FROM hrms.leaderboard_points
       WHERE tenant_id = $1 AND employee_id = $2
       GROUP BY reason ORDER BY total DESC`,
      [ctx.tenantId, ctx.actorId],
    ));

    const total = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
      `SELECT COALESCE(SUM(points), 0)::int AS total FROM hrms.leaderboard_points
       WHERE tenant_id = $1 AND employee_id = $2`,
      [ctx.tenantId, ctx.actorId],
    ));

    return reply.send({
      totalPoints: total.rows[0]?.total ?? 0,
      badge: getBadge(total.rows[0]?.total ?? 0),
      breakdown: breakdown.rows,
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // AI CHATBOT (Simple NLU — pattern matching for common HR queries)
  // ═══════════════════════════════════════════════════════════════════════════

  /** POST /v1/hrms/assistant — AI-powered HR assistant */
  app.post("/v1/hrms/assistant", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, STAFF_ROLES);
    const { message } = req.body as { message?: string };
    if (!message || message.trim().length < 2) {
      throw new HttpError(400, "INVALID_INPUT", "Message is required");
    }

    const query = message.toLowerCase().trim();
    let response: { text: string; data?: any; action?: string } | null = null;

    // ─── Leave balance query ──────────────────────────────────────────
    // Reads leave.hrms_leave_allocs (+ hrms_leave_types); hrms.leave_allocations never existed (UAT sweep 2026-10-29).
    if (query.includes("leave") && (query.includes("balance") || query.includes("how much") || query.includes("how many"))) {
      const bal = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
        `WITH me AS (
           SELECT id FROM employee.hrms_employees WHERE user_ref = $1 AND tenant_id = $2 LIMIT 1
         )
         SELECT t.code AS leave_type_code, t.name AS leave_type_name, a.total_days,
                COALESCE(a.balance_days_exact, a.balance_days) AS balance_days
         FROM leave.hrms_leave_allocs a
         JOIN me ON me.id = a.employee_id
         JOIN leave.hrms_leave_types t ON t.id = a.leave_type_id AND t.tenant_id = a.tenant_id
         WHERE a.tenant_id = $2 AND a.status = 'active'
           AND a.fy = (SELECT MAX(a2.fy) FROM leave.hrms_leave_allocs a2 WHERE a2.tenant_id = $2 AND a2.employee_id = me.id AND a2.status = 'active')
         ORDER BY t.code`,
        [ctx.actorId, ctx.tenantId],
      ));
      if (bal.rowCount && bal.rowCount > 0) {
        const summary = bal.rows.map((r: any) => `${r.leave_type_name}: ${r.balance_days}/${r.total_days} days`).join("\n");
        response = { text: `Here's your leave balance:\n\n${summary}`, data: bal.rows, action: "show_leave_balance" };
      } else {
        response = { text: "I couldn't find your leave allocation. Please check with HR." };
      }
    }
    // ─── Payslip query ────────────────────────────────────────────────
    else if (query.includes("salary") || query.includes("payslip") || query.includes("pay slip") || query.includes("net pay")) {
      response = { text: "You can view your latest payslip in the Payslips section. Would you like me to navigate there?", action: "navigate_payslips" };
    }
    // ─── Holiday query ────────────────────────────────────────────────
    // Reads leave.hrms_holidays; hrms.holidays never existed (UAT sweep 2026-10-29).
    else if (query.includes("holiday") || query.includes("next holiday") || query.includes("public holiday")) {
      const holidays = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
        `SELECT name, date, type FROM leave.hrms_holidays
         WHERE tenant_id = $1 AND date >= CURRENT_DATE
         ORDER BY date LIMIT 3`,
        [ctx.tenantId],
      ));
      if (holidays.rowCount && holidays.rowCount > 0) {
        const list = holidays.rows.map((h: any) => `• ${h.name} — ${h.date}`).join("\n");
        response = { text: `Upcoming holidays:\n\n${list}`, data: holidays.rows };
      } else {
        response = { text: "No upcoming holidays found in the calendar." };
      }
    }
    // ─── Attendance query ─────────────────────────────────────────────
    else if (query.includes("attendance") || query.includes("present") || query.includes("absent")) {
      response = { text: "Your attendance records are available in the Attendance section. You can also mark attendance via Geo Check-in.", action: "navigate_attendance" };
    }
    // ─── Manager / reporting ──────────────────────────────────────────
    else if (query.includes("manager") || query.includes("reporting to") || query.includes("who is my")) {
      const emp = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
        `SELECT manager_id AS reporting_to FROM employee.hrms_employees WHERE user_ref = $1 AND tenant_id = $2`,
        [ctx.actorId, ctx.tenantId],
      ));
      if (emp.rows[0]?.reporting_to) {
        // Was missing the tenant_id filter every other query in this file
        // carries -- harmless in practice (reporting_to is itself sourced
        // from a tenant-scoped lookup just above), but inconsistent and
        // one copy-paste away from a real cross-tenant read.
        const mgr = await withTenantGuc(ctx.tenantId, (pool) => pool.query(
          `SELECT e.full_name, ds.name AS designation FROM employee.hrms_employees e
           LEFT JOIN employee.hrms_designations ds ON ds.id = e.designation_id AND ds.tenant_id = e.tenant_id
           WHERE e.id = $1 AND e.tenant_id = $2`,
          [emp.rows[0].reporting_to, ctx.tenantId],
        ));
        if (mgr.rows[0]) {
          response = { text: `Your reporting manager is ${mgr.rows[0].full_name} (${mgr.rows[0].designation ?? '—'}).` };
        }
      }
      response = response ?? { text: "I couldn't find your reporting manager details." };
    }
    // ─── Policy / HR help ─────────────────────────────────────────────
    else if (query.includes("policy") || query.includes("rules") || query.includes("how to apply")) {
      response = { text: "You can find all HR policies in the Documents section. For leave policies, go to Leave > Policy Info. For specific questions, please raise a ticket with HR.", action: "navigate_documents" };
    }
    // ─── Loan status ──────────────────────────────────────────────────
    else if (query.includes("loan") || query.includes("advance") || query.includes("emi")) {
      response = { text: "Your loan and advance details are in the Loans & Advances section. I can navigate you there.", action: "navigate_loans" };
    }
    // ─── Greeting ─────────────────────────────────────────────────────
    else if (query.includes("hello") || query.includes("hi") || query.includes("hey")) {
      response = { text: "Hello! 👋 I'm your HR assistant. I can help you with:\n\n• Leave balance\n• Payslip info\n• Upcoming holidays\n• Attendance status\n• Your reporting manager\n• HR policies\n• Loan/advance status\n\nJust ask!" };
    }
    // ─── Fallback ─────────────────────────────────────────────────────
    else {
      response = { text: "I'm not sure I understand that. I can help with: leave balance, payslips, holidays, attendance, manager info, HR policies, and loan status. Try asking something like \"How much casual leave do I have?\"" };
    }

    return reply.send(response);
  });

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId, fieldErrors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })) });
    }
    if (err instanceof HttpError) return reply.code(err.status).send({ code: err.code, message: err.message, correlationId });
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId });
  });
}

function getBadge(points: number): string {
  if (points >= 500) return "diamond";
  if (points >= 300) return "platinum";
  if (points >= 200) return "gold";
  if (points >= 100) return "silver";
  if (points >= 50) return "bronze";
  return "starter";
}
