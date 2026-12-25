import { randomUUID } from "node:crypto";
import { publishF3Write } from "../../shared/f3-publish.js";
import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { hrmsContractConfig, hrmsContracts } from "./schema.js";
import { DomainError, daysUntilExpiry, calculateDurationMonths } from "./domain.js";
import { loadTypeRows, contractRulesFor } from "../employee/engagement-policy.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as employeeRepo from "../employee/repo.js";
import { hrmsEmployees } from "../employee/schema.js";
import { resolveEmployeeForActor } from "../employee/actor-link.js";
import { canReadEmployeeRecord, resolveManagerScopeIds } from "../../shared/self-scope.js";
import { todayIST } from "../../shared/ist.js";
import { projectFromTerms, reconcileTenantProjection } from "./projection.js";
import { resolveNotifyRoles, resolveLapsePolicy } from "./policy.js";
import { batchEmployees, batchDepartments, batchDesignations } from "../../shared/batch-resolve.js";
import {
  createContractBody,
  expiringDashboardQuery,
  activateContractBody,
  initiateRenewalBody,
  bulkRenewalBody,
  terminateContractBody,
  updateConfigBody,
  listContractsQuery,
  listRenewalsQuery,
  idParam,
  employeeIdParam,
} from "./validators.js";

const HR_ROLES = ["hr_admin", "hr_officer", "super_admin"];
const ALL_ROLES = [...HR_ROLES, "manager"];

/**
 * GAP-HR-CONTRACTUAL-02: the list route returned only the contracts table's
 * own columns (contractNo/dates/status), so hr/contractual's agency,
 * designation and employee-name columns were always "—" -- no page had ever
 * called this route at all. Resolves employee name/department/designation
 * via the SAME shared, in-process batch helper other list routes already
 * use (Rule-4 compliant by construction: no cross-module schema join).
 * agencyRef lives directly on hrms_employees (not resolved by
 * batchEmployees, which only carries the fields orgchart/seniority/
 * lifecycle already needed), so it gets its own narrow, tenant-scoped read
 * here rather than widening that shared helper's return shape for every
 * other caller.
 */
/** S8 G5: add the employees a project manager is responsible for to a manager-scope id list (opt-in per tenant). */
async function withProjectTeam(ctx: { tenantId: string; actorId: string }, scopeIds: string[]): Promise<string[]> {
  const cfg = await repo.getContractConfig(ctx.tenantId);
  if (!resolveNotifyRoles(cfg).includes("project_manager")) return scopeIds;
  const actorEmp = await resolveEmployeeForActor(ctx.tenantId, ctx.actorId);
  if (!actorEmp) return scopeIds;
  const team = await scopedRead((tx) =>
    tx.select({ id: hrmsEmployees.id }).from(hrmsEmployees)
      .where(and(eq(hrmsEmployees.tenantId, ctx.tenantId), eq(hrmsEmployees.projectManagerId, actorEmp.id))));
  return [...new Set([...scopeIds, ...team.map((t) => t.id)])];
}

async function enrichWithEmployee<T extends { employeeId: string }>(
  tenantId: string,
  rows: T[],
): Promise<Array<T & { employeeName: string; department: string; designation: string; agencyRef: string | null }>> {
  if (rows.length === 0) return [];
  const employeeIds = [...new Set(rows.map((r) => r.employeeId))];
  const [empMap, agencyRows] = await Promise.all([
    batchEmployees(tenantId, employeeIds),
    scopedRead((tx) =>
      tx
        .select({ id: hrmsEmployees.id, agencyRef: hrmsEmployees.agencyRef })
        .from(hrmsEmployees)
        .where(and(eq(hrmsEmployees.tenantId, tenantId), inArray(hrmsEmployees.id, employeeIds))),
    ),
  ]);
  const agencyMap = new Map(agencyRows.map((r) => [r.id, r.agencyRef]));
  const deptIds = [...empMap.values()].map((e) => e.departmentId);
  const desigIds = [...empMap.values()].map((e) => e.designationId);
  const [deptMap, desigMap] = await Promise.all([
    batchDepartments(tenantId, deptIds),
    batchDesignations(tenantId, desigIds),
  ]);
  return rows.map((r) => {
    const emp = empMap.get(r.employeeId);
    return {
      ...r,
      employeeName: emp?.fullName ?? "—",
      department: (emp && deptMap.get(emp.departmentId)) ?? "—",
      designation: (emp && desigMap.get(emp.designationId)) ?? "—",
      agencyRef: agencyMap.get(r.employeeId) ?? null,
    };
  });
}

/**
 * S8 G5: a project manager may see and initiate the renewal of the contracts of the people whose
 * hrms_employees.project_manager_id is their own employee record. Opt-in per tenant (contract_config.notify_roles
 * includes project_manager), so for every existing tenant this is false and the manager-scope rule is unchanged.
 * The renewal still needs HR approval (the checker); only the initiator rule widens.
 */
async function isProjectManagerOf(ctx: { tenantId: string; actorId: string }, employeeId: string): Promise<boolean> {
  const cfg = await repo.getContractConfig(ctx.tenantId);
  if (!resolveNotifyRoles(cfg).includes("project_manager")) return false;
  const actorEmp = await resolveEmployeeForActor(ctx.tenantId, ctx.actorId);
  if (!actorEmp) return false;
  const emp = await employeeRepo.findById(employeeId, ctx.tenantId);
  return emp?.projectManagerId === actorEmp.id;
}

/** CSV cell: quoted, and a leading = + - @ is neutralised so a spreadsheet never evaluates it as a formula. */
export function csvCell(v: unknown): string {
  let t = v === null || v === undefined ? "" : String(v);
  // Numbers (e.g. a negative daysRemaining) are data, not formulas: left alone. Text starting = + - @ tab CR LF is neutralised.
  if (typeof v !== "number" && /^[=+\-@\t\r\n]/.test(t)) t = `'${t}`;
  return `"${t.replace(/"/g, '""')}"`;
}

/** Pay fields inside contract terms. A project manager (who is not HR or the line manager) never sees these; the owner can relax it. */
const PAY_TERM_KEYS = ["compensationMinor", "currency"] as const;
function stripPayTerms<T>(terms: T): T {
  if (!terms || typeof terms !== "object" || Array.isArray(terms)) return terms;
  const out: Record<string, unknown> = { ...(terms as Record<string, unknown>) };
  for (const k of PAY_TERM_KEYS) delete out[k];
  return out as T;
}
function stripContractPay<T extends { terms?: unknown }>(c: T): T {
  return "terms" in c ? { ...c, terms: stripPayTerms(c.terms) } : c;
}
function stripRenewalPay<T extends { originalTerms?: unknown; newTerms?: unknown }>(r: T): T {
  return { ...r, ...("originalTerms" in r ? { originalTerms: stripPayTerms(r.originalTerms) } : {}), ...("newTerms" in r ? { newTerms: stripPayTerms(r.newTerms) } : {}) };
}
/** "full" = HR / self / line manager (unchanged), "pm" = project-manager-only path (pay stripped), null = no access. */
async function accessTo(ctx: { tenantId: string; actorId: string; roles: string[] } & Record<string, any>, employeeId: string): Promise<"full" | "pm" | null> {
  if (await canReadEmployeeRecord(ctx as never, employeeId)) return "full";
  return (await isProjectManagerOf(ctx, employeeId)) ? "pm" : null;
}

export async function contractRoutes(app: FastifyInstance): Promise<void> {
  // ─── Task 9.1 — Contract CRUD ───────────────────────────────────────────────

  app.post("/v1/hrms/contracts", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const body = createContractBody.parse(req.body);
    // Pre-check what the consumer would reject silently (NonRetryableError after a 202).
    const employee = await employeeRepo.findById(body.employeeId, ctx.tenantId);
    if (!employee) throw new HttpError(404, "EMPLOYEE_NOT_FOUND", "employee not found");
    // UAT D5/D6: legacy 'contract' AND canonical contractual staff (the 'contractual' category, or a tenant type mapped to it)
    // are contract staff; the engagement catalogue's max contract duration (contractual = 60 months) is enforced here.
    const { tenantTypes, canonical } = await loadTypeRows(ctx.tenantId);
    const rules = contractRulesFor(employee.employeeType, tenantTypes, canonical);
    if (!rules.eligible) {
      throw new HttpError(422, "EMPLOYEE_NOT_CONTRACT_TYPE", `employee is type '${employee.employeeType}'; a contract can only be created for contractual staff (engagement category 'contractual', or legacy type 'contract')`);
    }
    const months = calculateDurationMonths(body.startDate, body.endDate);
    if (rules.maxMonths != null && months > rules.maxMonths) {
      throw new HttpError(422, "CONTRACT_EXCEEDS_MAX_DURATION", `contract runs ${months} months; the maximum for ${rules.category === "legacy" ? "contract" : rules.category} staff is ${rules.maxMonths} months`);
    }
    const existing = await repo.getActiveContractForEmployee(ctx.tenantId, body.employeeId);
    if (existing) throw new HttpError(409, "ACTIVE_CONTRACT_EXISTS", "an active contract already exists for this employee");
    const result = await commands.createContract(ctx, body);
    return reply.code(202).send(result);
  });

  app.post("/v1/hrms/contracts/:id/activate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = activateContractBody.parse(req.body);
    if (!(await repo.getContractById(ctx.tenantId, id))) throw new HttpError(404, "CONTRACT_NOT_FOUND", "contract not found");
    const result = await commands.activateContract(ctx, id, body);
    return reply.code(202).send(result);
  });

  app.get("/v1/hrms/contracts", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const query = listContractsQuery.parse(req.query);
    const filters: { employeeId?: string; employeeIds?: string[]; status?: string } = {};
    if (query.employeeId) filters.employeeId = query.employeeId;
    if (query.status) filters.status = query.status;
    // Owner decision 2 (2026-10-14): a manager sees self + direct reports only;
    // HR stays tenant-wide. Empty scope (unlinked actor) matches nothing.
    const scopeIds = await resolveManagerScopeIds(ctx);
    if (scopeIds) filters.employeeIds = await withProjectTeam(ctx, scopeIds);
    const listOpts: { sort?: "endDate"; summaryToday?: string } = {};
    if (query.sort) listOpts.sort = query.sort;
    // Register counts are classified against the IST calendar date (what the officer sees),
    // not the server's UTC date.
    if (query.summary) listOpts.summaryToday = todayIST();
    const result = await repo.listContracts(ctx.tenantId, filters, { limit: query.limit, offset: query.offset }, listOpts);
    const enriched = await enrichWithEmployee(ctx.tenantId, result.data);
    const baseSet = scopeIds ? new Set(scopeIds) : null;
    const data = baseSet ? enriched.map((c) => (baseSet.has(c.employeeId) ? c : stripContractPay(c))) : enriched;
    return reply.send({ ...result, data });
  });

  app.get("/v1/hrms/contracts/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const { id } = idParam.parse(req.params);
    const contract = await repo.getContractById(ctx.tenantId, id);
    if (!contract) throw new HttpError(404, "CONTRACT_NOT_FOUND", "contract not found");
    const access = await accessTo(ctx, contract.employeeId);
    if (!access) throw new HttpError(404, "CONTRACT_NOT_FOUND", "contract not found");
    return reply.send({ data: access === "pm" ? stripContractPay(contract) : contract });
  });

  app.get("/v1/hrms/contracts/employee/:employeeId/history", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const { employeeId } = employeeIdParam.parse(req.params);
    const access = await accessTo(ctx, employeeId);
    if (!access) throw new HttpError(403, "FORBIDDEN", "you may only view contracts of yourself or your direct reports");
    const history = await repo.getContractHistory(ctx.tenantId, employeeId);
    return reply.send({ data: access === "pm" ? (history ?? []).map(stripContractPay) : history });
  });

  app.post("/v1/hrms/contracts/:id/terminate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = terminateContractBody.parse(req.body);
    if (!(await repo.getContractById(ctx.tenantId, id))) throw new HttpError(404, "CONTRACT_NOT_FOUND", "contract not found");
    const result = await commands.terminateContract(ctx, id, body);
    return reply.code(202).send(result);
  });

  // ─── Task 9.2 — Renewal and Bulk ───────────────────────────────────────────

  app.post("/v1/hrms/contracts/:id/renew", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const { id } = idParam.parse(req.params);
    const body = initiateRenewalBody.parse(req.body);

    // Check contract exists
    const contract = await repo.getContractById(ctx.tenantId, id);
    if (!contract) throw new HttpError(404, "CONTRACT_NOT_FOUND", "contract not found");
    if (!(await canReadEmployeeRecord(ctx, contract.employeeId)) && !(await isProjectManagerOf(ctx, contract.employeeId))) throw new HttpError(403, "FORBIDDEN", "you may only renew contracts of your direct reports");
    // Segregation of duties (owner follow-up 2026-10-14): an actor never acts on their own
    // record -- nobody, manager or HR, may initiate the renewal of their own contract.
    const actorEmp = await resolveEmployeeForActor(ctx.tenantId, ctx.actorId);
    if (actorEmp && actorEmp.id === contract.employeeId) {
      throw new HttpError(403, "SELF_RENEWAL_FORBIDDEN", "you cannot renew your own contract; another approver must initiate it");
    }

    // Check status valid for renewal (active, expiring, or escalated -- a lapsed contract of a flag_only tenant stays escalated until HR acts)
    // Escalated is renewable only on a flag_only tenant (where a lapsed contract stays escalated until HR acts); every other tenant keeps today's 422.
    const flagOnly = contract.status === "escalated" && resolveLapsePolicy(await scopedRead((tx) => repo.getContractConfigTx(tx, ctx.tenantId))).action === "flag_only";
    if (contract.status !== "active" && contract.status !== "expiring" && !(flagOnly && contract.status === "escalated")) {
      throw new HttpError(422, "INVALID_CONTRACT_STATUS", `cannot renew contract in status '${contract.status}'; must be active or expiring`);
    }

    // Check no pending renewal
    const pending = await repo.getPendingRenewalForContract(ctx.tenantId, id);
    if (pending) {
      throw new HttpError(409, "RENEWAL_IN_PROGRESS", "a pending renewal already exists for this contract");
    }

    // The consumer inserts the renewal with the id returned here, and new_terms is NOT NULL: carry the current terms forward
    // (overlaid by any supplied terms) so a renewal started without explicit terms is created instead of silently failing.
    const result = await commands.initiateRenewal(ctx, id, { ...body, newTerms: { ...((contract.terms as Record<string, unknown> | undefined) ?? {}), ...(body.newTerms ?? {}) }, initiatedBy: ctx.actorId });
    return reply.code(202).send(result);
  });

  app.post("/v1/hrms/contracts/bulk-renew", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const body = bulkRenewalBody.parse(req.body);
    const result = await commands.bulkRenewal(ctx, body);
    return reply.code(202).send(result);
  });

  app.get("/v1/hrms/contracts/renewals", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const query = listRenewalsQuery.parse(req.query);
    const filters: { contractId?: string; employeeId?: string; employeeIds?: string[]; status?: string } = {};
    if (query.contractId) filters.contractId = query.contractId;
    if (query.employeeId) filters.employeeId = query.employeeId;
    if (query.status) filters.status = query.status;
    const scopeIds = await resolveManagerScopeIds(ctx);
    if (scopeIds) filters.employeeIds = await withProjectTeam(ctx, scopeIds);
    const result = await repo.listRenewals(ctx.tenantId, filters, { limit: query.limit, offset: query.offset });
    if (!scopeIds) return reply.send(result);
    // Project-manager-only rows (employee outside the manager scope) lose pay fields.
    const baseSet = new Set(scopeIds);
    const cids = [...new Set(result.data.map((r) => r.contractId))];
    const owners = cids.length === 0 ? [] : await scopedRead((tx) =>
      tx.select({ id: hrmsContracts.id, employeeId: hrmsContracts.employeeId }).from(hrmsContracts)
        .where(and(eq(hrmsContracts.tenantId, ctx.tenantId), inArray(hrmsContracts.id, cids))));
    const ownerOf = new Map(owners.map((o) => [o.id, o.employeeId]));
    return reply.send({ ...result, data: result.data.map((r) => (baseSet.has(ownerOf.get(r.contractId) ?? "") ? r : stripRenewalPay(r))) });
  });

  app.get("/v1/hrms/contracts/renewals/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ALL_ROLES);
    const { id } = idParam.parse(req.params);
    const renewal = await repo.getRenewalById(ctx.tenantId, id);
    if (!renewal) throw new HttpError(404, "RENEWAL_NOT_FOUND", "renewal not found");
    const owner = await repo.getContractById(ctx.tenantId, renewal.contractId);
    const access = owner ? await accessTo(ctx, owner.employeeId) : null;
    if (!owner || !access) throw new HttpError(404, "RENEWAL_NOT_FOUND", "renewal not found");
    return reply.send({ data: access === "pm" ? stripRenewalPay(renewal) : renewal });
  });

  // ─── Task 9.3 — Dashboard and Config ───────────────────────────────────────

  app.get("/v1/hrms/contracts/dashboard/expiring", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const q = expiringDashboardQuery.parse(req.query);
    const live = await scopedRead((tx) => repo.getContractConfigTx(tx, ctx.tenantId));
    const contracts = await repo.getExpiringContractsDashboard(ctx.tenantId, resolveLapsePolicy(live).action === "flag_only");
    const asOf = new Date().toISOString().slice(0, 10);
    let rows = contracts ?? [];
    // S8 G5: project filter, project/manager columns and CSV are opt-in query params; with none of them the
    // response is exactly what it was before.
    if (q.projectId) rows = rows.filter((c) => projectFromTerms(c.terms).projectId === q.projectId);
    const enriched = rows.map((c) => ({
      ...c,
      daysRemaining: daysUntilExpiry(c.endDate, asOf),
      renewalStatus: c.status === "expiring" ? "pending" : "not_started",
    }));
    if (!q.projectId && !q.expand && q.format !== "csv") return reply.send({ data: enriched });

    const named = await enrichWithEmployee(ctx.tenantId, enriched);
    const ids = [...new Set(named.map((c) => c.employeeId))];
    const mgrRows = ids.length === 0 ? [] : await scopedRead((tx) =>
      tx.select({ id: hrmsEmployees.id, managerId: hrmsEmployees.managerId, projectManagerId: hrmsEmployees.projectManagerId })
        .from(hrmsEmployees)
        .where(and(eq(hrmsEmployees.tenantId, ctx.tenantId), inArray(hrmsEmployees.id, ids))));
    const mgrByEmp = new Map(mgrRows.map((r) => [r.id, r]));
    const mgrIds = [...new Set(mgrRows.flatMap((r) => [r.managerId, r.projectManagerId]).filter((v): v is string => !!v))];
    const mgrNames = mgrIds.length === 0 ? new Map() : await batchEmployees(ctx.tenantId, mgrIds);
    const full = named.map((c) => {
      const proj = projectFromTerms(c.terms);
      const m = mgrByEmp.get(c.employeeId);
      return {
        ...c,
        projectId: proj.projectId,
        projectCode: proj.projectCode,
        projectName: proj.projectName,
        projectManagerId: m?.projectManagerId ?? null,
        projectManagerName: m?.projectManagerId ? (mgrNames.get(m.projectManagerId)?.fullName ?? null) : null,
        lineManagerId: m?.managerId ?? null,
        lineManagerName: m?.managerId ? (mgrNames.get(m.managerId)?.fullName ?? null) : null,
      };
    });
    if (q.format === "csv") {
      const head = ["Contract No", "Employee", "Department", "Project Code", "Project", "Project Manager", "Line Manager", "Start Date", "End Date", "Days Remaining", "Status", "Renewal"];
      const lines = full.map((c) => [
        c.contractNo, c.employeeName, c.department, c.projectCode, c.projectName, c.projectManagerName, c.lineManagerName,
        c.startDate, c.endDate, c.daysRemaining, c.status, c.renewalStatus,
      ].map(csvCell).join(","));
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition", 'attachment; filename="contracts-expiring.csv"')
        .send([head.map(csvCell).join(","), ...lines].join("\r\n"));
    }
    return reply.send({ data: full });
  });

  // ─── S8 G5 — employee contract/project read-model: consistency check + rebuild ──────────────────────

  app.get("/v1/hrms/contracts/projection/check", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const enabled = await scopedRead(async (tx) => (await repo.getContractConfigTx(tx, ctx.tenantId))?.employeeProjectionEnabled === true);
    if (!enabled) return reply.send({ data: { enabled: false } });
    const r = await scopedRead((tx) => reconcileTenantProjection(tx, ctx.tenantId, false, { limit: 5000 }));
    return reply.send({ data: { enabled: true, checked: r.checked, drifted: r.drifted, consistent: r.drifted === 0, truncated: r.truncated } });
  });

  app.post("/v1/hrms/contracts/projection/reconcile", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const result = await commands.reconcileProjection(ctx);
    return reply.code(202).send(result);
  });

  app.get("/v1/hrms/contracts/config", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const config = await repo.getContractConfig(ctx.tenantId);
    return reply.send({ data: config });
  });

  app.patch("/v1/hrms/contracts/config", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const body = updateConfigBody.parse(req.body);

    // Build insert/update payloads explicitly to satisfy exactOptionalPropertyTypes
    const insertValues: Record<string, unknown> = { tenantId: ctx.tenantId, updatedAt: new Date() };
    const updateSet: Record<string, unknown> = { updatedAt: new Date(), version: sql`${hrmsContractConfig.version} + 1` };
    if (body.reminderMilestones !== undefined) {
      insertValues.reminderMilestones = body.reminderMilestones;
      updateSet.reminderMilestones = body.reminderMilestones;
    }
    if (body.approvalChain !== undefined) {
      insertValues.approvalChain = body.approvalChain;
      updateSet.approvalChain = body.approvalChain;
    }
    if (body.autoSeparationEnabled !== undefined) {
      insertValues.autoSeparationEnabled = body.autoSeparationEnabled;
      updateSet.autoSeparationEnabled = body.autoSeparationEnabled;
    }
    if (body.schedulerTimeUtc !== undefined) {
      insertValues.schedulerTimeUtc = body.schedulerTimeUtc;
      updateSet.schedulerTimeUtc = body.schedulerTimeUtc;
    }
    if (body.lapseAction !== undefined) {
      insertValues.lapseAction = body.lapseAction;
      updateSet.lapseAction = body.lapseAction;
    }
    if (body.graceDays !== undefined) {
      insertValues.graceDays = body.graceDays;
      updateSet.graceDays = body.graceDays;
    }
    if (body.notifyRoles !== undefined) {
      insertValues.notifyRoles = body.notifyRoles;
      updateSet.notifyRoles = body.notifyRoles;
    }
    if (body.employeeProjectionEnabled !== undefined) {
      insertValues.employeeProjectionEnabled = body.employeeProjectionEnabled;
      updateSet.employeeProjectionEnabled = body.employeeProjectionEnabled;
    }
    if (body.weeklyDigestEnabled !== undefined) {
      insertValues.weeklyDigestEnabled = body.weeklyDigestEnabled;
      updateSet.weeklyDigestEnabled = body.weeklyDigestEnabled;
    }

    const result = await publishF3Write(ctx, "contracts_routes__0", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });

    // Invalidate cached config
    await cache.invalidate(`hrms:${ctx.tenantId}:contract:config`) as any;
    return reply.send({ data: result });
  });

  // ─── Error Handler ──────────────────────────────────────────────────────────

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId, fieldErrors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })) });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ code: err.code, message: err.message, correlationId });
    }
    if (err instanceof DomainError) {
      const domainErr = err as DomainError;
      return reply.code(422).send({ code: domainErr.code, message: domainErr.message, details: domainErr.details, correlationId });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId });
  });
}
