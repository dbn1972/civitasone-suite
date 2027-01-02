import { eq, and, or, gte, lte, inArray, ne, sql, desc } from "drizzle-orm";
import { db, scopedRead} from "../../shared/db.js";
import {
  hrmsLeaveTypes, hrmsLeaveAllocs, hrmsLeaveApps, hrmsLeaveTenantConfig,
  type LeaveAppRow, type LeaveAllocRow,
} from "./schema.js";
import { DEFAULT_LEAVE_TENANT_CONFIG, type LeaveTenantConfig } from "./domain.js";
import { hrmsLeavePolicyRules, type LeavePolicyRuleRow } from "./policy-schema.js";
import { hrmsEmployees } from "../employee/schema.js";
import { istToday } from "@civitasone/schemas/validators";
import { resolveVersionAsOfTx } from "./policy-version-repo.js";
import type { LeavePolicyVersion } from "./policy-version.js";


export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function findAllocById(id: string): Promise<LeaveAllocRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(hrmsLeaveAllocs).where(eq(hrmsLeaveAllocs.id, id)).limit(1));
  return rows[0] ?? null;
}

/** Tx-scoped variant of findAllocById -- see .claude/skills/16-production-readiness-audit.md section 1. */
export async function findAllocByIdTx(tx: Writer, id: string): Promise<LeaveAllocRow | null> {
  const rows = await (tx as typeof db).select().from(hrmsLeaveAllocs).where(eq(hrmsLeaveAllocs.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function findAllocByEmpAndType(
  tenantId: string, employeeId: string, leaveTypeId: string, fy: string
): Promise<LeaveAllocRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(hrmsLeaveAllocs)
    .where(and(
      eq(hrmsLeaveAllocs.tenantId, tenantId),
      eq(hrmsLeaveAllocs.employeeId, employeeId),
      eq(hrmsLeaveAllocs.leaveTypeId, leaveTypeId),
      eq(hrmsLeaveAllocs.fy, fy),
    )).limit(1));
  return rows[0] ?? null;
}

export async function findLeaveAppById(id: string, tenantId: string): Promise<LeaveAppRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(hrmsLeaveApps)
    .where(and(eq(hrmsLeaveApps.id, id), eq(hrmsLeaveApps.tenantId, tenantId)))
    .limit(1));
  return rows[0] ?? null;
}

/** Tx-scoped variant of findLeaveAppById -- see .claude/skills/16-production-readiness-audit.md section 1. */
export async function findLeaveAppByIdTx(tx: Writer, id: string, tenantId: string): Promise<LeaveAppRow | null> {
  const rows = await (tx as typeof db).select().from(hrmsLeaveApps)
    .where(and(eq(hrmsLeaveApps.id, id), eq(hrmsLeaveApps.tenantId, tenantId)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * GAP-HR-LEAVE-HISTORY-01: this used to take no offset and no ORDER BY at
 * all, so which rows came back beyond `limit` was arbitrary (DB physical
 * order) and the caller's own `limit` query param was silently never even
 * threaded through to it (see queries.getLeaveApplicationsByEmp). Newest
 * first, with a tie-break on id for a fully deterministic order across
 * pages when createdAt collides (same-transaction inserts can share a
 * timestamp).
 */
export async function findLeaveAppsByEmp(tenantId: string, employeeId: string, limit = 100, offset = 0): Promise<LeaveAppRow[]> {
  return scopedRead((tx) => tx.select().from(hrmsLeaveApps)
    .where(and(eq(hrmsLeaveApps.tenantId, tenantId), eq(hrmsLeaveApps.employeeId, employeeId)))
    .orderBy(desc(hrmsLeaveApps.createdAt), desc(hrmsLeaveApps.id))
    .limit(limit).offset(offset));
}

/**
 * GAP-HR-LEAVE-HISTORY-01: real total for the employee-scoped history read —
 * replaces the previous `meta.total = data.length`, which silently
 * under-reported once an employee had more applications than the (ignored)
 * page size.
 */
export async function countLeaveAppsByEmp(tenantId: string, employeeId: string): Promise<number> {
  const rows = await scopedRead((tx) => tx.select({ count: sql<number>`count(*)::int` }).from(hrmsLeaveApps)
    .where(and(eq(hrmsLeaveApps.tenantId, tenantId), eq(hrmsLeaveApps.employeeId, employeeId))));
  return rows[0]?.count ?? 0;
}

/**
 * GAP-HR-LEAVE-HISTORY-01 (fix step 3): per-status counts over the FULL set
 * (not just the current page) so the history page's stat tiles never
 * under-report once real pagination replaces "fetch up to N and count what
 * came back".
 */
export async function countLeaveAppsByEmpByStatus(tenantId: string, employeeId: string): Promise<Record<string, number>> {
  const rows = await scopedRead((tx) => tx.select({ status: hrmsLeaveApps.status, count: sql<number>`count(*)::int` })
    .from(hrmsLeaveApps)
    .where(and(eq(hrmsLeaveApps.tenantId, tenantId), eq(hrmsLeaveApps.employeeId, employeeId)))
    .groupBy(hrmsLeaveApps.status));
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
}

/**
 * GAP-HR-LEAVE-03/04: added `employeeIds` (SQL-level scoping, replacing a
 * post-fetch filter applied on top of an already limit/offset-truncated
 * tenant-wide page -- see leave/routes.ts's GET /leave-requests) and an
 * ORDER BY for deterministic, newest-first pages. `employeeIds`: `undefined`
 * = unscoped (HR, unchanged); an explicit empty array short-circuits to no
 * rows without a DB round-trip (mirrors listLeaveAllocations' convention).
 */
export async function findLeaveAppsByTenant(
  tenantId: string,
  limit = 100,
  offset = 0,
  employeeIds?: string[],
): Promise<LeaveAppRow[]> {
  if (employeeIds && employeeIds.length === 0) return [];
  const conditions = [eq(hrmsLeaveApps.tenantId, tenantId)];
  if (employeeIds) conditions.push(inArray(hrmsLeaveApps.employeeId, employeeIds));
  return scopedRead((tx) => tx.select().from(hrmsLeaveApps)
    .where(and(...conditions))
    .orderBy(desc(hrmsLeaveApps.createdAt), desc(hrmsLeaveApps.id))
    .limit(limit).offset(offset));
}

/**
 * GAP-HR-LEAVE-03: per-status counts over the caller's WHOLE visible set (same
 * tenant + `employeeIds` scope as findLeaveAppsByTenant), not just the page that
 * was returned -- so a stat tile / "Showing N of M" never under-reports once a
 * tenant has more requests than one page. `employeeIds`: `undefined` =
 * unscoped (HR); an explicit empty array = no rows, no DB round-trip.
 */
export async function countLeaveAppsByTenantByStatus(tenantId: string, employeeIds?: string[]): Promise<Record<string, number>> {
  if (employeeIds && employeeIds.length === 0) return {};
  const conditions = [eq(hrmsLeaveApps.tenantId, tenantId)];
  if (employeeIds) conditions.push(inArray(hrmsLeaveApps.employeeId, employeeIds));
  const rows = await scopedRead((tx) => tx.select({ status: hrmsLeaveApps.status, count: sql<number>`count(*)::int` })
    .from(hrmsLeaveApps)
    .where(and(...conditions))
    .groupBy(hrmsLeaveApps.status));
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
}

/** GAP-HR-LEAVE-APPROVALS-04: tenant-scoped fetch of specific applications by id (bounded by the caller's <=50 ids). */
export async function findLeaveAppsByIds(tenantId: string, ids: string[]): Promise<LeaveAppRow[]> {
  if (ids.length === 0) return [];
  return scopedRead((tx) => tx.select().from(hrmsLeaveApps)
    .where(and(eq(hrmsLeaveApps.tenantId, tenantId), inArray(hrmsLeaveApps.id, ids)))
    .orderBy(desc(hrmsLeaveApps.createdAt), desc(hrmsLeaveApps.id))
    .limit(ids.length));
}

export async function listLeaveTypesByTenant(tenantId: string, limit = 100): Promise<Array<typeof hrmsLeaveTypes.$inferSelect>> {
  return scopedRead((tx) => tx.select().from(hrmsLeaveTypes).where(eq(hrmsLeaveTypes.tenantId, tenantId)).limit(limit));
}

/**
 * HIGH fix (LOP-ignores-leave-type bug): single-leave-type lookup backing
 * internal/routes.ts's new GET .../leave-types/:id/lop-fraction-bps, which
 * payroll-service's hrms-client.ts calls (mirroring the existing
 * attendance-lop-applies internal lookup) to resolve a leave type's paid/
 * unpaid classification at LOP-ledger-write time.
 */
export async function findLeaveTypeById(id: string, tenantId: string): Promise<typeof hrmsLeaveTypes.$inferSelect | null> {
  const rows = await scopedRead((tx) => tx.select().from(hrmsLeaveTypes)
    .where(and(eq(hrmsLeaveTypes.id, id), eq(hrmsLeaveTypes.tenantId, tenantId)))
    .limit(1));
  return rows[0] ?? null;
}

export async function listAllocsForEmployee(tenantId: string, employeeId: string, limit = 200): Promise<LeaveAllocRow[]> {
  return scopedRead((tx) => tx.select().from(hrmsLeaveAllocs)
    .where(and(eq(hrmsLeaveAllocs.tenantId, tenantId), eq(hrmsLeaveAllocs.employeeId, employeeId), eq(hrmsLeaveAllocs.status, "active")))
    .limit(limit));
}

/**
 * Date-range clash predicate shared by the route pre-check and the apply consumer.
 * Besides the normal overlap test it also matches an active row that STARTS on the same date,
 * even if that row is malformed (to_date < from_date, pre-validation data): such a row misses the
 * range test but still collides with ux_leave_apps_active (tenant, employee, from_date, type,
 * day_part), which used to surface as an async duplicate-key failure after the user saw "submitted".
 */
function sameDaysOrSameStart(fromDate: string, toDate: string) {
  return or(
    and(lte(hrmsLeaveApps.fromDate, toDate), gte(hrmsLeaveApps.toDate, fromDate)),
    eq(hrmsLeaveApps.fromDate, fromDate),
  )!;
}

/**
 * DEF-LM-002 (T&A-LM-0283): Find leave applications for the same employee whose
 * date range overlaps [fromDate, toDate]. Only ACTIVE applications block a new
 * one — pending (awaiting approval) and approved. Rejected/cancelled/draft
 * applications never conflict. Two ranges overlap when
 * existing.fromDate <= new.toDate AND existing.toDate >= new.fromDate.
 * Dates are stored as ISO `date` (YYYY-MM-DD) so lexical comparison is correct.
 * An optional excludeId lets callers ignore a specific application (e.g. when
 * re-validating an edit of the same record).
 */
export async function findOverlappingLeaveApps(
  tenantId: string,
  employeeId: string,
  fromDate: string,
  toDate: string,
  excludeId?: string,
): Promise<LeaveAppRow[]> {
  return scopedRead((tx) => {
    const conditions = [
      eq(hrmsLeaveApps.tenantId, tenantId),
      eq(hrmsLeaveApps.employeeId, employeeId),
      inArray(hrmsLeaveApps.status, ["pending", "approved"]),
      sameDaysOrSameStart(fromDate, toDate),
    ];
    if (excludeId) conditions.push(ne(hrmsLeaveApps.id, excludeId));
    return tx.select().from(hrmsLeaveApps).where(and(...conditions)).limit(50);
  });
}

/** Tx-scoped twin of findOverlappingLeaveApps (the apply consumer re-checks inside its own transaction). */
export async function findOverlappingLeaveAppsTx(
  tx: Writer, tenantId: string, employeeId: string, fromDate: string, toDate: string,
): Promise<LeaveAppRow[]> {
  return (tx as typeof db).select().from(hrmsLeaveApps).where(and(
    eq(hrmsLeaveApps.tenantId, tenantId),
    eq(hrmsLeaveApps.employeeId, employeeId),
    inArray(hrmsLeaveApps.status, ["pending", "approved"]),
    sameDaysOrSameStart(fromDate, toDate),
  )).limit(50);
}

/** Serialises concurrent leave applications of one employee, so the overlap re-check cannot race. */
export async function lockEmployeeLeave(tx: Writer, tenantId: string, employeeId: string): Promise<void> {
  await (tx as typeof db).execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`leave-apply:${tenantId}:${employeeId}`}, 0))`);
}

/**
 * CLOS3-S5-08: approved leave periods of ONE employee overlapping [fromDate, toDate]
 * (inclusive), as bare {startDate,endDate} pairs. Approved only -- pending/rejected/
 * cancelled leave must not remove a day from another service's schedule.
 */
export async function findApprovedLeavePeriods(
  tenantId: string,
  employeeId: string,
  fromDate: string,
  toDate: string,
): Promise<Array<{ startDate: string; endDate: string }>> {
  const rows = await scopedRead((tx) => tx.select({ fromDate: hrmsLeaveApps.fromDate, toDate: hrmsLeaveApps.toDate })
    .from(hrmsLeaveApps)
    .where(and(
      eq(hrmsLeaveApps.tenantId, tenantId),
      eq(hrmsLeaveApps.employeeId, employeeId),
      eq(hrmsLeaveApps.status, "approved"),
      lte(hrmsLeaveApps.fromDate, toDate),
      gte(hrmsLeaveApps.toDate, fromDate),
    ))
    .orderBy(hrmsLeaveApps.fromDate)
    .limit(200));
  return rows.map((r) => ({ startDate: r.fromDate, endDate: r.toDate }));
}

export async function findApprovedLeaveInMonth(tenantId: string, month: string): Promise<LeaveAppRow[]> {
  const rows = await scopedRead((tx) => tx.select().from(hrmsLeaveApps)
    .where(and(eq(hrmsLeaveApps.tenantId, tenantId), eq(hrmsLeaveApps.status, "approved")))
    .limit(500));
  return rows.filter((r) => (r.fromDate ?? "").startsWith(month) || (r.toDate ?? "").startsWith(month));
}

export async function insertLeaveType(tx: Writer, row: typeof hrmsLeaveTypes.$inferInsert): Promise<void> {
  await tx.insert(hrmsLeaveTypes).values(row);
}

/**
 * GAP-HR-LEAVE-ALLOCATE-02: onConflictDoNothing against the new
 * (tenant_id, employee_id, leave_type_id, fy) unique index (migration 0163)
 * -- defense in depth alongside commands.ts's synchronous 409 pre-check,
 * which alone cannot close the race between two concurrent requests both
 * passing that check before either's consumer-side INSERT commits. A
 * losing race is now a silent no-op (the winner's row stands), not a
 * unique-constraint-violation crash in this async consumer.
 */
export async function insertLeaveAlloc(tx: Writer, row: typeof hrmsLeaveAllocs.$inferInsert): Promise<void> {
  await tx.insert(hrmsLeaveAllocs).values(row).onConflictDoNothing({
    target: [hrmsLeaveAllocs.tenantId, hrmsLeaveAllocs.employeeId, hrmsLeaveAllocs.leaveTypeId, hrmsLeaveAllocs.fy],
  });
}

export async function insertLeaveApp(tx: Writer, row: typeof hrmsLeaveApps.$inferInsert): Promise<void> {
  await tx.insert(hrmsLeaveApps).values(row);
}

export async function updateLeaveApp(tx: Writer, id: string, patch: Partial<typeof hrmsLeaveApps.$inferInsert>): Promise<void> {
  await tx.update(hrmsLeaveApps).set({ ...patch, updatedAt: new Date() }).where(eq(hrmsLeaveApps.id, id));
}

/**
 * H2 — Race-safe approve: update only if current status is still 'pending'.
 * Returns the number of rows updated (1 = success, 0 = already processed by
 * another worker). Callers must check the return value and throw
 * LEAVE_ALREADY_PROCESSED when 0 to prevent double-approval under concurrency.
 */
export async function approveLeaveApp(tx: Writer, id: string, patch: Partial<typeof hrmsLeaveApps.$inferInsert>): Promise<number> {
  const result = await tx.update(hrmsLeaveApps)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(hrmsLeaveApps.id, id), eq(hrmsLeaveApps.status, "pending")))
    .returning({ id: hrmsLeaveApps.id });
  return result.length;
}

// GAP-HR-LEAVE-APPLY-05: the effective balance is the NEW numeric column when
// it has ever been written, else the legacy integer. balance_days is always
// FLOOR(result) so a legacy whole-day reader can never see more balance than
// the employee has. balance_days_exact is written ONLY when the result is
// fractional or the column was already non-NULL: an integer-only balance that
// only ever sees whole-day approve/cancel keeps balance_days_exact NULL, i.e.
// behaves exactly as before this feature.
const effectiveBalanceSql = sql`COALESCE(${hrmsLeaveAllocs.balanceDaysExact}, ${hrmsLeaveAllocs.balanceDays}::numeric)`;
const exactAfter = (op: "-" | "+", days: number) => sql`CASE
  WHEN ${hrmsLeaveAllocs.balanceDaysExact} IS NULL AND (${effectiveBalanceSql} ${sql.raw(op)} ${days}::numeric) = floor(${effectiveBalanceSql} ${sql.raw(op)} ${days}::numeric)
  THEN NULL::numeric
  ELSE ${effectiveBalanceSql} ${sql.raw(op)} ${days}::numeric END`;

export async function debitLeaveBalance(tx: Writer, allocId: string, days: number): Promise<void> {
  // H7 FIX: Guarded atomic UPDATE prevents lost updates under concurrency.
  // WHERE effective balance >= days ensures we never go negative; RETURNING confirms success.
  // If no rows are updated, the balance was insufficient (concurrent approval drained it).
  const result = await tx.update(hrmsLeaveAllocs)
    .set({
      balanceDaysExact: exactAfter("-", days),
      balanceDays: sql`FLOOR(${effectiveBalanceSql} - ${days}::numeric)::int`,
      updatedAt: new Date(),
    })
    .where(and(eq(hrmsLeaveAllocs.id, allocId), eq(hrmsLeaveAllocs.status, "active"), sql`${effectiveBalanceSql} >= ${days}`))
    .returning({ balanceDays: hrmsLeaveAllocs.balanceDays });
  if (result.length === 0) {
    throw new Error(`INSUFFICIENT_LEAVE_BALANCE: allocation ${allocId} has fewer than ${days} days remaining`);
  }
}

export async function creditLeaveBalance(tx: Writer, allocId: string, days: number): Promise<void> {
  // H7 FIX: Atomic credit (no read-modify-write). Safe under concurrency.
  await tx.update(hrmsLeaveAllocs)
    .set({
      balanceDaysExact: exactAfter("+", days),
      balanceDays: sql`FLOOR(${effectiveBalanceSql} + ${days}::numeric)::int`,
      updatedAt: new Date(),
    })
    .where(eq(hrmsLeaveAllocs.id, allocId));
}

// ─── GAP-HR-LEAVE-APPLY-05: per-tenant half-day / short-leave switch ──────────

export async function getLeaveTenantConfig(tenantId: string): Promise<LeaveTenantConfig> {
  const rows = await scopedRead((tx) => tx.select().from(hrmsLeaveTenantConfig)
    .where(eq(hrmsLeaveTenantConfig.tenantId, tenantId)).limit(1));
  const r = rows[0];
  return r ? { halfDayEnabled: r.halfDayEnabled, shortLeaveEnabled: r.shortLeaveEnabled } : DEFAULT_LEAVE_TENANT_CONFIG;
}

export async function upsertLeaveTenantConfig(
  tx: Writer, tenantId: string, cfg: LeaveTenantConfig, actorId: string,
): Promise<void> {
  await tx.insert(hrmsLeaveTenantConfig).values({
    tenantId, halfDayEnabled: cfg.halfDayEnabled, shortLeaveEnabled: cfg.shortLeaveEnabled,
    createdBy: actorId, updatedBy: actorId,
  }).onConflictDoUpdate({
    target: hrmsLeaveTenantConfig.tenantId,
    set: {
      halfDayEnabled: cfg.halfDayEnabled, shortLeaveEnabled: cfg.shortLeaveEnabled,
      updatedBy: actorId, updatedAt: new Date(),
      version: sql`${hrmsLeaveTenantConfig.version} + 1`,
    },
  });
}

// ─── DOM-009: tenant-configured leave policy lookups ───────────────────────
// Reads the real, admin-editable `hrms_leave_policy_rules` table (already
// written to by policy-admin-routes.ts / f3-consumer.ts) so the apply path
// and the allocation/credit path stop substituting the hardcoded
// rules-engine.ts catalog for every tenant. Two variants, matching every
// other dual-lookup pair in this file: a `scopedRead`-based one for route
// handlers / rules-engine.ts (not already inside a transaction), and a
// `...Tx` one that reads through a caller-supplied `tx` for consumers that
// are already inside a db.transaction() — see
// .claude/skills/16-production-readiness-audit.md section 1 for why a nested
// scopedRead() inside an open transaction can deadlock the pool under load.

export async function findTenantLeavePolicy(
  tenantId: string, leaveTypeId: string, employeeType: string,
): Promise<LeavePolicyRuleRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(hrmsLeavePolicyRules)
    .where(and(
      eq(hrmsLeavePolicyRules.tenantId, tenantId),
      eq(hrmsLeavePolicyRules.leaveTypeId, leaveTypeId),
      eq(hrmsLeavePolicyRules.employeeType, employeeType),
      eq(hrmsLeavePolicyRules.isActive, true),
    )).limit(1));
  return rows[0] ?? null;
}

/** Tx-scoped variant of findTenantLeavePolicy -- see note above. */
export async function findTenantLeavePolicyTx(
  tx: Writer, tenantId: string, leaveTypeId: string, employeeType: string,
): Promise<LeavePolicyRuleRow | null> {
  const rows = await (tx as typeof db).select().from(hrmsLeavePolicyRules)
    .where(and(
      eq(hrmsLeavePolicyRules.tenantId, tenantId),
      eq(hrmsLeavePolicyRules.leaveTypeId, leaveTypeId),
      eq(hrmsLeavePolicyRules.employeeType, employeeType),
      eq(hrmsLeavePolicyRules.isActive, true),
    )).limit(1);
  return rows[0] ?? null;
}

/**
 * DOM-009 — resolve the raw ingredients the EL-cap decision needs for one
 * allocation: the employee's own employeeType (as stored on their record —
 * this is the same free-text value an HR admin picks when configuring a
 * policy row, which may differ from the rules-engine's narrower default
 * EmployeeType bucket), the leave type's code (for the platform-default
 * fallback catalog in rules-engine.ts), and the tenant's admin-configured
 * policy row for that (tenantId, leaveTypeId, employeeType) combination, if
 * one exists. Tx-scoped: called from inside the leaveAllocate consumer's own
 * open transaction, so it must read through that same `tx` (see the
 * nested-transaction-deadlock note above) rather than opening a second one.
 */
export async function findAccumulationCapInputsTx(
  tx: Writer, tenantId: string, employeeId: string, leaveTypeId: string,
): Promise<{ policyRow: LeavePolicyRuleRow | null; leaveCode: string; employeeType: string; datedPolicy?: LeavePolicyVersion | null }> {
  const [emp] = await (tx as typeof db).select({ employeeType: hrmsEmployees.employeeType })
    .from(hrmsEmployees).where(eq(hrmsEmployees.id, employeeId)).limit(1);
  const employeeType = emp?.employeeType ?? "permanent";
  const [lt] = await (tx as typeof db).select({ code: hrmsLeaveTypes.code })
    .from(hrmsLeaveTypes).where(eq(hrmsLeaveTypes.id, leaveTypeId)).limit(1);
  const policyRow = await findTenantLeavePolicyTx(tx, tenantId, leaveTypeId, employeeType);
  // Effective-dated version as of the credit date (today, IST): the alloc is being credited now.
  const leaveCode = lt?.code ?? "";
  const datedPolicy = leaveCode ? await resolveVersionAsOfTx(tx, tenantId, leaveCode.toUpperCase(), istToday()) : null;
  return { policyRow, leaveCode, employeeType, datedPolicy };
}
