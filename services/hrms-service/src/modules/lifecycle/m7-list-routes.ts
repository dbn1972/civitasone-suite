/**
 * Module 7 tenant-wide list endpoints.
 * These flat-list GET routes match what the frontend pages expect —
 * the existing routes only expose per-employee (:id) paths or use
 * the /lifecycle/ prefix the frontend doesn't include.
 */
import { zodFieldErrors } from "@civitasone/schemas/http";
import type { FastifyInstance } from "fastify";
import { ZodError, z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { scopedRead } from "../../shared/db.js";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { hrmsEmployees, hrmsDepartments, hrmsDesignations, hrmsProbationExtensions } from "../employee/schema.js";
import { hrmsTransfers, hrmsPromotions, hrmsSeparations } from "../lifecycle/schema.js";
import { hrmsServiceBookEntries } from "../service-book/schema.js";
import { SERVICE_BOOK_TRANSFER_TYPES, SERVICE_BOOK_PROMOTION_TYPES } from "../service-book/constants.js";
import { toServiceBookListEntry } from "../service-book/list-shape.js";
import { hrmsDeputations } from "../deputation/schema.js";
import { loadProbationMonthsResolver, defaultProbationEnd } from "../employee/probation-period.js";
import { findLatestConfirmationRecommendations } from "../employee/repo.js";
import { resolveEmployeeForActor } from "../employee/actor-link.js";

const HR_ROLES = ["hr_admin", "hr_officer", "super_admin"];

async function batchEmployees(
  tenantId: string,
  employeeIds: string[],
): Promise<Map<string, { fullName: string; departmentId: string; designationId: string; dateOfJoining: string }>> {
  if (employeeIds.length === 0) return new Map();
  const rows = await scopedRead((tx) =>
    tx
      .select({ id: hrmsEmployees.id, fullName: hrmsEmployees.fullName, departmentId: hrmsEmployees.departmentId, designationId: hrmsEmployees.designationId, dateOfJoining: hrmsEmployees.dateOfJoining })
      .from(hrmsEmployees)
      .where(and(eq(hrmsEmployees.tenantId, tenantId), inArray(hrmsEmployees.id, employeeIds))),
  );
  return new Map(rows.map((e) => [e.id, e]));
}

async function batchDepartments(tenantId: string, deptIds: string[]): Promise<Map<string, string>> {
  if (deptIds.length === 0) return new Map();
  const rows = await scopedRead((tx) =>
    tx
      .select({ id: hrmsDepartments.id, name: hrmsDepartments.name })
      .from(hrmsDepartments)
      .where(and(eq(hrmsDepartments.tenantId, tenantId), inArray(hrmsDepartments.id, deptIds))),
  );
  return new Map(rows.map((d) => [d.id, d.name]));
}

async function batchDesignations(tenantId: string, desigIds: string[]): Promise<Map<string, string>> {
  if (desigIds.length === 0) return new Map();
  const rows = await scopedRead((tx) =>
    tx
      .select({ id: hrmsDesignations.id, name: hrmsDesignations.name })
      .from(hrmsDesignations)
      .where(and(eq(hrmsDesignations.tenantId, tenantId), inArray(hrmsDesignations.id, desigIds))),
  );
  return new Map(rows.map((d) => [d.id, d.name]));
}

/**
 * GAP-HR-CONFIRMATION-05: batch-resolve each employee's CURRENT probation end
 * to the newEndDate of their most recently recorded extension, when one
 * exists. Mirrors employee/repo.ts's findCurrentProbationEnd (single-
 * employee version, used by the extension route's pre-check) -- see that
 * function's own comment for why the +2y default formula is duplicated
 * rather than shared across the module boundary instead of migrating this
 * file's existing local batch* pattern.
 */
async function batchLatestProbationExtensions(tenantId: string, employeeIds: string[]): Promise<Map<string, string>> {
  if (employeeIds.length === 0) return new Map();
  const rows = await scopedRead((tx) =>
    tx
      .select({ employeeId: hrmsProbationExtensions.employeeId, newEndDate: hrmsProbationExtensions.newEndDate, createdAt: hrmsProbationExtensions.createdAt })
      .from(hrmsProbationExtensions)
      .where(and(eq(hrmsProbationExtensions.tenantId, tenantId), inArray(hrmsProbationExtensions.employeeId, employeeIds)))
      .orderBy(desc(hrmsProbationExtensions.createdAt)),
  );
  const map = new Map<string, string>();
  for (const r of rows) {
    if (!map.has(r.employeeId)) map.set(r.employeeId, r.newEndDate); // first seen per id, in desc order, is the latest
  }
  return map;
}

export async function m7ListRoutes(app: FastifyInstance): Promise<void> {
  // Transfer list — frontend calls GET /api/v1/hrms/transfers (no /lifecycle/ prefix)
  app.get("/v1/hrms/transfers", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    // IDOR fix (EMPLOYEES-DETAIL-01): the frontend's employee-detail page
    // passes ?employeeId= expecting to see just that one employee's
    // transfer history, but this route parsed no query params at all and
    // always returned the WHOLE tenant's transfers regardless -- silently
    // ignoring the filter it was given. Mirrors this same file's own GET
    // /v1/hrms/service-book, which already supports this correctly.
    const q = z.object({ employeeId: z.string().uuid().optional() }).parse(req.query);
    const rows = await scopedRead((tx) =>
      tx.select().from(hrmsTransfers).where(
        q.employeeId
          ? and(eq(hrmsTransfers.tenantId, ctx.tenantId), eq(hrmsTransfers.employeeId, q.employeeId))
          : eq(hrmsTransfers.tenantId, ctx.tenantId),
      ).orderBy(hrmsTransfers.effectiveDate, hrmsTransfers.id).limit(500),
    );
    if (rows.length === 0) return reply.send({ data: [] });
    const empMap = await batchEmployees(ctx.tenantId, [...new Set(rows.map((r) => r.employeeId))]);
    const data = rows.map((r) => ({
      id: r.id,
      employee: empMap.get(r.employeeId)?.fullName ?? "—",
      fromOffice: r.fromStation ?? r.fromDeptId ?? "—",
      toOffice: r.toStation ?? r.toDeptId ?? "—",
      transferDate: r.effectiveDate,
      orderNo: r.orderNo ?? r.orderRef ?? "—",
      relievingDate: r.relievedDate ?? "—",
      status: r.status,
    }));
    return reply.send({ data, hasMore: rows.length === 500 });
  });

  // Promotion list — frontend calls GET /api/v1/hrms/promotions (no /lifecycle/ prefix)
  app.get("/v1/hrms/promotions", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    // IDOR fix (EMPLOYEES-DETAIL-01): same "filter silently ignored" gap as
    // GET /v1/hrms/transfers above -- see that route's comment.
    const q = z.object({ employeeId: z.string().uuid().optional() }).parse(req.query);
    const rows = await scopedRead((tx) =>
      tx.select().from(hrmsPromotions).where(
        q.employeeId
          ? and(eq(hrmsPromotions.tenantId, ctx.tenantId), eq(hrmsPromotions.employeeId, q.employeeId))
          : eq(hrmsPromotions.tenantId, ctx.tenantId),
      // GAP-HR-PROMOTION-01: newest first, like the sibling GET
      // /v1/hrms/lifecycle/promotions -- this list is capped at 500 and reports
      // `hasMore`, so ascending order would have cut off the MOST RECENT
      // promotions in a tenant with a long history.
      ).orderBy(desc(hrmsPromotions.effectiveDate), desc(hrmsPromotions.id)).limit(500),
    );
    if (rows.length === 0) return reply.send({ data: [] });
    const empIds = [...new Set(rows.map((r) => r.employeeId))];
    const empMap = await batchEmployees(ctx.tenantId, empIds);
    const desigIds = [
      ...new Set([
        ...rows.map((r) => r.fromDesigId).filter(Boolean) as string[],
        ...rows.map((r) => r.toDesigId).filter(Boolean) as string[],
      ]),
    ];
    const desigMap = await batchDesignations(ctx.tenantId, desigIds);
    const deptIds = [...new Set([...empMap.values()].map((e) => e.departmentId))];
    const deptMap = await batchDepartments(ctx.tenantId, deptIds);
    const data = rows.map((r) => {
      const emp = empMap.get(r.employeeId);
      return {
        id: r.id,
        employee: emp?.fullName ?? "—",
        department: emp ? (deptMap.get(emp.departmentId) ?? "—") : "—",
        fromGrade: r.fromDesigId ? (desigMap.get(r.fromDesigId) ?? "—") : "—",
        toGrade: r.toDesigId ? (desigMap.get(r.toDesigId) ?? "—") : "—",
        effectiveDate: r.effectiveDate,
        orderNo: r.orderRef ?? "—",
        // GAP-HR-PROMOTION-01: carry the rest of what the raw lifecycle list
        // carried so nothing is lost by making this enriched list the page's
        // single source. newBasicMinor is a Postgres bigint (paise): JSON has
        // no bigint type and this service has no global BigInt serializer, so
        // it is sent as a decimal string (null when no new basic was recorded)
        // -- the same shape GET /v1/hrms/lifecycle/promotions sends and the
        // web formatMoney() accepts.
        orderRef: r.orderRef ?? null,
        newBasicMinor: r.newBasicMinor != null ? r.newBasicMinor.toString() : null,
        currency: r.currency,
        createdAt: r.createdAt,
        status: r.status,
      };
    });
    return reply.send({ data, hasMore: rows.length === 500 });
  });

  // Service book tenant-wide list — frontend calls GET /api/v1/hrms/service-book
  // Optional ?employeeId= scopes it to one employee (used by the employee
  // profile's "Service Book" quick-action deep link, which previously always
  // showed the whole tenant's entries with no way to filter to just one person).
  app.get("/v1/hrms/service-book", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    // GAP-HR-SERVICE-BOOK-04: limit/offset are new (was a hard, unpaged
    // LIMIT 1000); GAP-HR-SERVICE-BOOK-02: fromPosting was always "—" with
    // no such field in the data model -- dropped in favour of the existing
    // "detail" field (see -02 below).
    const q = z.object({
      employeeId: z.string().uuid().optional(),
      limit: z.coerce.number().int().min(1).max(1000).default(1000),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    const whereClause = q.employeeId
      ? and(eq(hrmsServiceBookEntries.tenantId, ctx.tenantId), eq(hrmsServiceBookEntries.employeeId, q.employeeId))
      : eq(hrmsServiceBookEntries.tenantId, ctx.tenantId);
    // GAP-HR-SERVICE-BOOK-04: was ORDER BY effectiveDate ASC -- once a scope
    // held >1000 entries, the OLDEST 1000 were returned and the newest
    // silently dropped with no signal to the caller. DESC + limit/offset now,
    // and the stat counts below come from full-scope aggregates (not the
    // loaded page), per GAP-HR-SERVICE-BOOK-05's shared type-bucket constants.
    const [rows, totalRows, employeeRows, transferRows, promotionRows] = await Promise.all([
      scopedRead((tx) =>
        tx.select().from(hrmsServiceBookEntries).where(whereClause)
          .orderBy(desc(hrmsServiceBookEntries.effectiveDate), desc(hrmsServiceBookEntries.id))
          .limit(q.limit).offset(q.offset),
      ),
      scopedRead((tx) => tx.select({ count: sql<number>`count(*)::int` }).from(hrmsServiceBookEntries).where(whereClause)),
      // Distinct employees with at least one entry in scope -- the "Employees"
      // stat card must reflect the whole scope, not just the loaded page.
      scopedRead((tx) => tx.select({ count: sql<number>`count(distinct ${hrmsServiceBookEntries.employeeId})::int` }).from(hrmsServiceBookEntries).where(whereClause)),
      scopedRead((tx) => tx.select({ count: sql<number>`count(*)::int` }).from(hrmsServiceBookEntries)
        .where(and(whereClause, inArray(hrmsServiceBookEntries.entryType, [...SERVICE_BOOK_TRANSFER_TYPES])))),
      scopedRead((tx) => tx.select({ count: sql<number>`count(*)::int` }).from(hrmsServiceBookEntries)
        .where(and(whereClause, inArray(hrmsServiceBookEntries.entryType, [...SERVICE_BOOK_PROMOTION_TYPES])))),
    ]);
    const total = totalRows[0]?.count ?? 0;
    const meta = {
      total,
      hasMore: q.offset + rows.length < total,
      employeesTotal: employeeRows[0]?.count ?? 0,
      transfersTotal: transferRows[0]?.count ?? 0,
      promotionsTotal: promotionRows[0]?.count ?? 0,
    };
    if (rows.length === 0) return reply.send({ data: [], meta });
    const empMap = await batchEmployees(ctx.tenantId, [...new Set(rows.map((r) => r.employeeId))]);
    const data = rows.map((r) => toServiceBookListEntry(r, empMap.get(r.employeeId)?.fullName ?? "—"));
    return reply.send({ data, meta });
  });

  // Deputation list — frontend calls GET /api/v1/hrms/deputation (singular, no employee scope)
  app.get("/v1/hrms/deputation", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    // IDOR fix (EMPLOYEES-DETAIL-01): same "filter silently ignored" gap as
    // GET /v1/hrms/transfers above -- see that route's comment.
    const q = z.object({ employeeId: z.string().uuid().optional() }).parse(req.query);
    const rows = await scopedRead((tx) =>
      tx.select().from(hrmsDeputations).where(
        q.employeeId
          ? and(eq(hrmsDeputations.tenantId, ctx.tenantId), eq(hrmsDeputations.employeeId, q.employeeId))
          : eq(hrmsDeputations.tenantId, ctx.tenantId),
      ).orderBy(hrmsDeputations.tenureFrom, hrmsDeputations.id).limit(500),
    );
    if (rows.length === 0) return reply.send({ data: [] });
    const empMap = await batchEmployees(ctx.tenantId, [...new Set(rows.map((r) => r.employeeId))]);
    const data = rows.map((r) => {
      const from = r.tenureFrom;
      const to = r.tenureTo;
      const months = from && to
        ? Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / (1000 * 60 * 60 * 24 * 30)))
        : 0;
      return {
        id: r.id,
        // GAP-HR-EMPLOYEES-DETAIL-01: the row now names its employee by id (the
        // display name above is not a key), so a caller can verify -- and a
        // profile page can defensively filter on -- who a deputation belongs to.
        employeeId: r.employeeId,
        employee: empMap.get(r.employeeId)?.fullName ?? "—",
        parentOrg: r.parentCadre,
        deputationOrg: r.borrowingDepartment,
        fromDate: r.tenureFrom,
        toDate: r.tenureTo,
        period: months > 0 ? `${months} mo` : "—",
        status: r.status,
        // GAP-HR-DEPUTATION-03: the card already rendered a "Revised
        // Compensation" field, but this route never sent it (there is no
        // such column) -- the field was permanently dead. The real stored
        // value is deputationAllowanceMinor (paise/month); serialize as a
        // string, never a JS number, since it is a bigint column (money
        // precision rule). recallStatus is dropped from the response and
        // the web card entirely: no such concept exists on this schema.
        deputationAllowanceMinor: r.deputationAllowanceMinor?.toString() ?? null,
      };
    });
    return reply.send({ data, hasMore: rows.length === 500 });
  });

  // Probation confirmations — employees on probation whose confirmation is due
  app.get("/v1/hrms/confirmations", async (req, reply) => {
    const ctx = resolveContext(req);
    // GAP-HR-CONFIRMATION-01: a reporting manager reads their own reports' probationers so they can
    // record a recommendation; HR keeps the whole tenant.
    requireRole(ctx, [...HR_ROLES, "manager"]);
    const isHr = ctx.roles.some((r) => HR_ROLES.includes(r));
    let reportIds: string[] | undefined;
    if (!isHr) {
      const actorEmp = await resolveEmployeeForActor(ctx.tenantId, ctx.actorId);
      if (!actorEmp) return reply.send({ data: [], hasMore: false });
      const reports = await scopedRead((tx) => tx.select({ id: hrmsEmployees.id }).from(hrmsEmployees)
        .where(and(eq(hrmsEmployees.tenantId, ctx.tenantId), eq(hrmsEmployees.managerId, actorEmp.id))));
      reportIds = reports.map((r) => r.id);
      if (reportIds.length === 0) return reply.send({ data: [], hasMore: false });
    }
    const employees = await scopedRead((tx) =>
      tx
        .select({
          id: hrmsEmployees.id,
          fullName: hrmsEmployees.fullName,
          departmentId: hrmsEmployees.departmentId,
          designationId: hrmsEmployees.designationId,
          dateOfJoining: hrmsEmployees.dateOfJoining,
          confirmationDate: hrmsEmployees.confirmationDate,
          employeeType: hrmsEmployees.employeeType,
          status: hrmsEmployees.status,
        })
        .from(hrmsEmployees)
        .where(and(
          eq(hrmsEmployees.tenantId, ctx.tenantId), eq(hrmsEmployees.status, "probation"),
          reportIds ? inArray(hrmsEmployees.id, reportIds) : undefined,
        ))
        .orderBy(hrmsEmployees.dateOfJoining, hrmsEmployees.id)
        .limit(500),
    );
    if (employees.length === 0) return reply.send({ data: [] });
    const deptIds = [...new Set(employees.map((e) => e.departmentId))];
    const deptMap = await batchDepartments(ctx.tenantId, deptIds);
    // GAP-HR-CONFIRMATION-01 (partial): designation was never resolved
    // before, so every card showed "—"; batch-resolve it the same way
    // department already is. The separate manager-recommendation workflow
    // (who records it, whether it's mandatory before Confirm) has no
    // default in the Day-0 decision packet and stays undecided -- see this
    // GAP's own PR description. managerRecommendation is deliberately still
    // omitted below (the web card already defaults an absent value to
    // "pending" / "Awaiting Manager", so this is a no-op, not a regression).
    const desigIds = [...new Set(employees.map((e) => e.designationId))];
    const desigMap = await batchDesignations(ctx.tenantId, desigIds);
    // GAP-HR-CONFIRMATION-05: an employee's probation end is the default
    // (joining + the probation period configured for their employee type --
    // employee/probation-period.ts, 24 months when the type configures none)
    // unless a later extension was recorded for them.
    const extensionMap = await batchLatestProbationExtensions(ctx.tenantId, employees.map((e) => e.id));
    // GAP-HR-CONFIRMATION-01: the reporting manager's CURRENT recommendation; "pending" when none recorded.
    const recommendationMap = await findLatestConfirmationRecommendations(ctx.tenantId, employees.map((e) => e.id));
    const probationMonthsFor = await loadProbationMonthsResolver(ctx.tenantId);
    const data = employees.map((e) => {
      const probationMonths = probationMonthsFor(e.employeeType);
      const probationEnd = extensionMap.get(e.id) ?? defaultProbationEnd(e.dateOfJoining, probationMonths) ?? "—";
      return {
        id: e.id,
        employee: e.fullName,
        department: deptMap.get(e.departmentId) ?? "—",
        designation: desigMap.get(e.designationId) ?? "—",
        joiningDate: e.dateOfJoining ?? "—",
        // The configured probation period (months) the default end was derived
        // from; shown on the card so the length is never an unstated assumption.
        probationMonths,
        probationEnd,
        dueDate: e.confirmationDate ?? probationEnd,
        managerRecommendation: recommendationMap.get(e.id)?.recommendation ?? "pending",
        managerRecommendationRemark: recommendationMap.get(e.id)?.remark ?? null,
        status: "probation",
      };
    });
    return reply.send({ data, hasMore: employees.length === 500 });
  });

  // Retirement / separation queue — hrmsSeparations joined with employee data
  app.get("/v1/hrms/retirements", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const rows = await scopedRead((tx) =>
      tx.select().from(hrmsSeparations).where(eq(hrmsSeparations.tenantId, ctx.tenantId)).orderBy(hrmsSeparations.effectiveDate, hrmsSeparations.id).limit(500),
    );
    if (rows.length === 0) return reply.send({ data: [] });
    const empIds = [...new Set(rows.map((r) => r.employeeId))];
    const empMap = await batchEmployees(ctx.tenantId, empIds);
    const desigIds = [...new Set([...empMap.values()].map((e) => e.designationId).filter(Boolean) as string[])];
    const desigMap = await batchDesignations(ctx.tenantId, desigIds);
    const deptIds = [...new Set([...empMap.values()].map((e) => e.departmentId))];
    const deptMap = await batchDepartments(ctx.tenantId, deptIds);
    const data = rows.map((r) => {
      const emp = empMap.get(r.employeeId);
      return {
        id: r.id,
        employee: emp?.fullName ?? "—",
        department: emp ? (deptMap.get(emp.departmentId) ?? "—") : "—",
        designation: emp?.designationId ? (desigMap.get(emp.designationId) ?? "—") : "—",
        superannuationDate: r.effectiveDate,
        separationType: r.separationType,
        status: r.status,
        // GAP-HR-RETIREMENT-02: batchEmployees already selects dateOfJoining
        // (used by the confirmations queue above) -- just wasn't threaded
        // through here, so calcYOS on the web side always fell to its "no
        // joiningDate" branch and returned 0.
        joiningDate: emp?.dateOfJoining ?? undefined,
      };
    });
    return reply.send({ data, hasMore: rows.length === 500 });
  });

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) { return reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId, retryable: false, fieldErrors: zodFieldErrors(err.issues) }); }
    if (err instanceof HttpError) { return reply.code(err.status).send({ code: err.code, message: err.message, correlationId, retryable: false }); }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
  });
}
