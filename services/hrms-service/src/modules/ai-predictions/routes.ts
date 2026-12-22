/**
 * AI Predictions Module
 *
 * Rule-based scoring — replace with ML model when training data available
 *
 * Endpoints:
 *  GET /v1/hrms/ai/attrition-risk    — employees at risk of leaving
 *  GET /v1/hrms/ai/succession        — recommended successors for key positions
 *  GET /v1/hrms/ai/workforce-insights — summary stats and trends
 *  GET /v1/hrms/ai/leave-prediction  — predicted leave utilization for next month
 *
 * Scoring logic:
 *  - Attrition: tenure < 2yr + no promotion in 3yr + low APAR score
 *  - Succession: same dept + higher APAR + right grade level
 *  - Leave prediction: based on historical patterns
 */
import type { FastifyInstance } from "fastify";
import { z, ZodError } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { sqlClient } from "../../shared/db.js";
import { resolveManagerScopeIds } from "../../shared/self-scope.js";
import { getPolicy } from "../policy-settings/repo.js";
import { withRawTenantGuc } from "@civitasone/db";

const READER_ROLES = ["hr_admin", "hr_officer", "super_admin", "manager"];

/**
 * Tenant GUC wrapper for this module's raw sqlClient template-literal
 * queries. This module has no Drizzle schema attached (same situation as
 * medical/routes.ts), so none of its queries ever set app.tenant_id: every
 * table touched below (hrms_employees, hrms_departments, hrms_designations,
 * appraisal.hrms_appraisals, leave.hrms_leave_apps) is under FORCE ROW LEVEL
 * SECURITY, so unwrapped they fail CLOSED for the hrms_svc (NOBYPASSRLS)
 * role and silently return zero rows -- never an error -- regardless of the
 * WHERE tenant_id filter already present in each query. See @civitasone/db's
 * withRawTenantGuc doc comment: this exact shape was already found and
 * fixed elsewhere in hrms-service (medical/routes.ts, workforce-planning
 * module) -- this module was missed by that sweep. Discovered while fixing
 * the wrong-table-reference 500s below: fixing the table references alone
 * left attrition-risk/succession/leave-prediction returning 200 with
 * silently empty/zero data instead of crashing, which is arguably worse
 * (see PR description). Originally applied only to those three endpoints;
 * workforce-insights below shared the same gap (five more bare sqlClient
 * calls against employee.hrms_employees) and has now been wrapped the same
 * way.
 */
function withTenantGuc<T>(
  tenantId: string,
  fn: (tx: typeof sqlClient) => Promise<T>,
): Promise<T> {
  return withRawTenantGuc(sqlClient, tenantId, fn);
}

const ATTRITION_META = {
  algorithm: "rule-based",
  factors: ["tenure < 2yr (+40)", "no promotion in 3yr (+30)", "low APAR < 60 (+30)"],
  maxScore: 100,
};
const SUCCESSION_META = {
  algorithm: "rule-based",
  factors: ["same department", "grade level proximity", "APAR score (60%)", "tenure (40%)"],
};

export async function aiPredictionsRoutes(app: FastifyInstance): Promise<void> {
  // Rule-based scoring — replace with ML model when training data available
  // Attrition risk: tenure < 2yr + no promotion in 3yr + low APAR score
  app.get("/v1/hrms/ai/attrition-risk", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);

    const query = z.object({
      limit: z.coerce.number().int().min(1).max(100).default(25),
      minScore: z.coerce.number().min(0).max(100).default(50),
    }).parse(req.query);

    // Rule-based scoring — replace with ML model when training data available
    // Owner decision 2 (2026-10-14): a manager sees self + direct reports only;
    // HR stays tenant-wide. Empty scope (unlinked actor) => nothing (fail closed).
    const scope = await resolveManagerScopeIds(ctx);
    if (scope && scope.length === 0) return reply.send({ data: [], meta: ATTRITION_META });

    // Risk factors:
    //   +40 if tenure < 2 years
    //   +30 if no promotion (designation change) in last 3 years
    //   +30 if latest APAR score < 60 (out of 100)
    const rows = await withTenantGuc(ctx.tenantId, (tx) => tx`
      WITH risk_scores AS (
        SELECT
          e.id,
          e.employee_no,
          e.full_name,
          d.name AS department,
          dg.name AS designation,
          e.date_of_joining,
          EXTRACT(YEAR FROM AGE(CURRENT_DATE, e.date_of_joining::date)) AS tenure_years,
          (
            CASE WHEN EXTRACT(YEAR FROM AGE(CURRENT_DATE, e.date_of_joining::date)) < 2 THEN 40 ELSE 0 END
            + CASE WHEN NOT EXISTS (
                SELECT 1 FROM employee.hrms_employees hist
                WHERE hist.id = e.id AND hist.updated_at > (CURRENT_DATE - INTERVAL '3 years')
                  AND hist.designation_id != e.designation_id
              ) THEN 30 ELSE 0 END
            + CASE WHEN COALESCE((
                -- employee.apar_records never existed (wrong schema AND wrong
                -- table name). The real per-appraisal grade is
                -- appraisal.hrms_appraisals.overall_grade -- the weighted mean
                -- of appraisal.hrms_apar_scores' per-attribute (1..10) scores,
                -- computed and persisted by apar/engine.ts's computeOverallGrade
                -- (see apar/routes.ts's disclose/finalise handlers). It lives on
                -- a 1..10 scale, not 0..100, so it is projected ×10 here to keep
                -- this endpoint's existing 0..100 scale/thresholds/comments
                -- unchanged below. NULL (appraisal not yet graded) is excluded
                -- so COALESCE's "no score on record" default still applies.
                SELECT ap.overall_grade * 10 FROM appraisal.hrms_appraisals ap
                WHERE ap.employee_id = e.id AND ap.tenant_id = e.tenant_id
                  AND ap.overall_grade IS NOT NULL
                ORDER BY ap.appraisal_period DESC LIMIT 1
              ), 70) < 60 THEN 30 ELSE 0 END
          ) AS risk_score
        FROM employee.hrms_employees e
        JOIN employee.hrms_departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
        JOIN employee.hrms_designations dg ON dg.id = e.designation_id AND dg.tenant_id = e.tenant_id
        WHERE e.tenant_id = ${ctx.tenantId} AND e.status NOT IN ('separated', 'retired')
          ${scope ? tx`AND e.id IN ${tx(scope)}` : tx``}
      )
      SELECT * FROM risk_scores
      WHERE risk_score >= ${query.minScore}
      ORDER BY risk_score DESC
      LIMIT ${query.limit}
    `);

    return reply.send({ data: rows, meta: ATTRITION_META });
  });

  // Rule-based scoring — replace with ML model when training data available
  // Succession: same dept + higher APAR + right grade level
  app.get("/v1/hrms/ai/succession", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);

    const query = z.object({
      positionId: z.string().uuid().optional(),
      departmentId: z.string().uuid().optional(),
      limit: z.coerce.number().int().min(1).max(50).default(10),
    }).parse(req.query);

    // Owner decision 2: manager => incumbents AND candidates limited to self +
    // direct reports (a candidate outside the team would expose another
    // manager's report and their APAR-derived score). HR tenant-wide.
    const scope = await resolveManagerScopeIds(ctx);
    if (scope && scope.length === 0) return reply.send({ data: [], meta: SUCCESSION_META });

    // Rule-based scoring — replace with ML model when training data available
    // Finds employees in same department at one grade level below
    // who have high APAR scores, sorted by suitability
    // S8-G4: a tenant on private grade bands has no 7th CPC level (every designation is level 0), so the
    // "one to two levels below" rule runs on the band ladder instead: position = the band's place in the tenant's
    // bands ordered by rank (dense_rank), so "one level below" means "the next band down", whatever the rank
    // numbers are. A designation with no band has no position (NULL) and neither seeds nor fills a succession.
    // A cpc7 tenant takes the `dg.level` / `cdg.level` branches below -- the same predicates as before.
    const bandTenant = (await getPolicy(ctx.tenantId, "pay_scale")).kind === "private_bands";
    const rows = await withTenantGuc(ctx.tenantId, (tx) => tx`
      WITH ${bandTenant ? tx`band_pos AS (
        SELECT id, dense_rank() OVER (ORDER BY rank)::int AS pos
        FROM employee.hrms_grade_bands WHERE tenant_id = ${ctx.tenantId}
      ),` : tx``}
      target_positions AS (
        SELECT DISTINCT e.department_id, ${bandTenant ? tx`bp.pos` : tx`dg.level`} AS target_level, dg.name AS position_name, e.id AS incumbent_id
        FROM employee.hrms_employees e
        JOIN employee.hrms_designations dg ON dg.id = e.designation_id AND dg.tenant_id = e.tenant_id
        ${bandTenant ? tx`LEFT JOIN band_pos bp ON bp.id = dg.grade_band_id` : tx``}
        WHERE e.tenant_id = ${ctx.tenantId}
          AND e.status NOT IN ('separated', 'retired')
          ${query.departmentId ? tx`AND e.department_id = ${query.departmentId}` : tx``}
          ${query.positionId ? tx`AND e.id = ${query.positionId}` : tx``}
          ${scope ? tx`AND e.id IN ${tx(scope)}` : tx``}
          AND ${bandTenant ? tx`bp.pos >= 2` : tx`dg.level >= 5`}
      ),
      candidates AS (
        SELECT
          tp.position_name,
          tp.incumbent_id,
          e.id AS candidate_id,
          e.employee_no,
          e.full_name,
          d.name AS department,
          cdg.name AS current_designation,
          ${bandTenant ? tx`cbp.pos` : tx`cdg.level`} AS candidate_level,
          tp.target_level,
          -- Same employee.apar_records fix as attrition-risk above: real data
          -- comes from appraisal.hrms_appraisals.overall_grade (1..10 scale,
          -- projected ×10 here for the same reason -- see that endpoint's
          -- comment), averaged over the last 3 *graded* appraisals.
          COALESCE((
            SELECT AVG(latest.overall_grade * 10)::numeric(5,2) FROM (
              SELECT overall_grade FROM appraisal.hrms_appraisals
              WHERE employee_id = e.id AND tenant_id = e.tenant_id
                AND overall_grade IS NOT NULL
              ORDER BY appraisal_period DESC LIMIT 3
            ) latest
          ), 0) AS avg_apar_score,
          EXTRACT(YEAR FROM AGE(CURRENT_DATE, e.date_of_joining::date)) AS tenure_years
        FROM employee.hrms_employees e
        JOIN employee.hrms_departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
        JOIN employee.hrms_designations cdg ON cdg.id = e.designation_id AND cdg.tenant_id = e.tenant_id
        ${bandTenant ? tx`LEFT JOIN band_pos cbp ON cbp.id = cdg.grade_band_id` : tx``}
        CROSS JOIN target_positions tp
        WHERE e.tenant_id = ${ctx.tenantId}
          AND e.status NOT IN ('separated', 'retired')
          AND e.department_id = tp.department_id
          AND ${bandTenant ? tx`cbp.pos` : tx`cdg.level`} BETWEEN (tp.target_level - 2) AND (tp.target_level - 1)
          AND e.id != tp.incumbent_id
          ${scope ? tx`AND e.id IN ${tx(scope)}` : tx``}
      )
      SELECT *,
        (avg_apar_score * 0.6 + LEAST(tenure_years, 20) * 2) AS suitability_score
      FROM candidates
      ORDER BY suitability_score DESC
      LIMIT ${query.limit}
    `);

    return reply.send({ data: rows, meta: SUCCESSION_META });
  });

  // Workforce insights — summary stats and trends
  app.get("/v1/hrms/ai/workforce-insights", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);

    // Rule-based scoring — replace with ML model when training data available
    const [headcount] = await withTenantGuc(ctx.tenantId, (tx) => tx`
      SELECT COUNT(*)::int AS total
      FROM employee.hrms_employees
      WHERE tenant_id = ${ctx.tenantId} AND status NOT IN ('separated', 'retired')
    `);

    const [avgTenure] = await withTenantGuc(ctx.tenantId, (tx) => tx`
      SELECT GREATEST(0, ROUND(AVG(EXTRACT(YEAR FROM AGE(CURRENT_DATE, date_of_joining::date)))::numeric, 1)) AS avg_years
      FROM employee.hrms_employees
      WHERE tenant_id = ${ctx.tenantId} AND status NOT IN ('separated', 'retired')
        AND date_of_joining <= CURRENT_DATE AND date_of_joining >= DATE '1950-01-01'
    `);

    const [retiringThisYear] = await withTenantGuc(ctx.tenantId, (tx) => tx`
      SELECT COUNT(*)::int AS count
      FROM employee.hrms_employees
      WHERE tenant_id = ${ctx.tenantId}
        AND status NOT IN ('separated', 'retired')
        AND date_of_birth IS NOT NULL
        AND (date_of_birth + INTERVAL '60 years') BETWEEN CURRENT_DATE AND (CURRENT_DATE + INTERVAL '1 year')
    `);

    const joinsByMonth = await withTenantGuc(ctx.tenantId, (tx) => tx`
      SELECT TO_CHAR(date_of_joining::date, 'YYYY-MM') AS month, COUNT(*)::int AS joins
      FROM employee.hrms_employees
      WHERE tenant_id = ${ctx.tenantId}
        AND date_of_joining::date >= (CURRENT_DATE - INTERVAL '12 months')
      GROUP BY month ORDER BY month
    `);

    const separationsByMonth = await withTenantGuc(ctx.tenantId, (tx) => tx`
      SELECT TO_CHAR(updated_at, 'YYYY-MM') AS month, COUNT(*)::int AS separations
      FROM employee.hrms_employees
      WHERE tenant_id = ${ctx.tenantId}
        AND status = 'separated'
        AND updated_at >= (CURRENT_DATE - INTERVAL '12 months')
      GROUP BY month ORDER BY month
    `);

    return reply.send({
      data: {
        totalHeadcount: headcount?.total ?? 0,
        avgTenureYears: avgTenure?.avg_years ?? 0,
        retiringWithin1Year: retiringThisYear?.count ?? 0,
        trends: {
          joinsLast12Months: joinsByMonth,
          separationsLast12Months: separationsByMonth,
        },
      },
    });
  });

  // Rule-based scoring — replace with ML model when training data available
  // Leave prediction: based on historical patterns
  app.get("/v1/hrms/ai/leave-prediction", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);

    const query = z.object({
      departmentId: z.string().uuid().optional(),
    }).parse(req.query);

    // Rule-based scoring — replace with ML model when training data available
    // F88: "next month" is computed ONCE, in UTC, from day 1 of the month.
    // The old `d.setMonth(d.getMonth() + 1)` overflowed on the 29th-31st
    // (Oct 31 -> "Nov 31" -> Dec 1, so it predicted December) and mixed
    // server-local getMonth() with UTC toISOString(). The DB session and
    // the leave bucketing (EXTRACT(MONTH FROM from_date::date)) are UTC, so
    // UTC is used here and the same month number is passed into the SQL,
    // so the label and the bucketed data can never disagree.
    const now = new Date();
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const nextMonthNum = nextMonth.getUTCMonth() + 1; // 1-12
    const nextMonthStr = `${nextMonth.getUTCFullYear()}-${String(nextMonthNum).padStart(2, "0")}`;

    // Predict next month's leave based on same month in previous years
    const rows = await withTenantGuc(ctx.tenantId, (tx) => tx`
      WITH historical AS (
        SELECT
          la.employee_id,
          EXTRACT(MONTH FROM la.from_date::date) AS leave_month,
          COUNT(*)::int AS leave_count,
          -- leave.hrms_leave_apps has no start_date/end_date columns either
          -- (that was a second bug hiding behind the schema-prefix one): the
          -- real columns are from_date/to_date, and days_applied is already
          -- stored per-row, so summing it directly is both correct and
          -- simpler than re-deriving day counts from date arithmetic.
          SUM(la.days_applied)::int AS total_days
        FROM leave.hrms_leave_apps la
        JOIN employee.hrms_employees e ON e.id = la.employee_id AND e.tenant_id = la.tenant_id
        WHERE la.tenant_id = ${ctx.tenantId}
          AND la.status = 'approved'
          ${query.departmentId ? tx`AND e.department_id = ${query.departmentId}` : tx``}
          AND la.from_date::date >= (CURRENT_DATE - INTERVAL '3 years')
        GROUP BY la.employee_id, leave_month
      )
      SELECT
        leave_month::int AS month,
        ROUND(AVG(leave_count)::numeric, 1) AS avg_leave_applications,
        ROUND(AVG(total_days)::numeric, 1) AS avg_leave_days,
        COUNT(DISTINCT employee_id)::int AS employees_with_history
      FROM historical
      WHERE leave_month = ${nextMonthNum}
      GROUP BY leave_month
    `);

    return reply.send({
      data: {
        predictedMonth: nextMonthStr,
        prediction: rows[0] ?? {
          month: nextMonthNum,
          avg_leave_applications: 0,
          avg_leave_days: 0,
          employees_with_history: 0,
        },
        confidence: rows.length > 0 ? "medium" : "low",
        basis: "3-year historical pattern for same calendar month",
      },
      meta: {
        algorithm: "rule-based",
        note: "Based on historical leave patterns. Replace with ML model when training data available.",
      },
    });
  });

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
