import { eq, and, or, ilike, inArray, desc, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { hrmsApplications, hrmsScreeningEvents, type ScreeningEventRow } from "./schema.js";
import { findJobOpeningByTenant } from "./repo.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
type ApplicationRow = typeof hrmsApplications.$inferSelect;

export async function findApplication(tenantId: string, id: string): Promise<ApplicationRow | null> {
  return scopedRead((tx) => findApplicationTx(tx, tenantId, id));
}

/** Tx-scoped variant of findApplication -- see .claude/skills/16-production-readiness-audit.md section 1. */
export async function findApplicationTx(tx: Writer, tenantId: string, id: string): Promise<ApplicationRow | null> {
  const rows = await (tx as typeof db).select().from(hrmsApplications)
    .where(and(eq(hrmsApplications.tenantId, tenantId), eq(hrmsApplications.id, id))).limit(1);
  return rows[0] ?? null;
}

export async function listApplicationsForVacancy(tenantId: string, jobOpeningId: string, limit = 500): Promise<ApplicationRow[]> {
  return scopedRead((tx) => listApplicationsForVacancyTx(tx, tenantId, jobOpeningId, limit));
}

/** Tx-scoped variant of listApplicationsForVacancy -- see .claude/skills/16-production-readiness-audit.md section 1. */
export async function listApplicationsForVacancyTx(tx: Writer, tenantId: string, jobOpeningId: string, limit = 500): Promise<ApplicationRow[]> {
  return (tx as typeof db).select().from(hrmsApplications)
    .where(and(eq(hrmsApplications.tenantId, tenantId), eq(hrmsApplications.jobOpeningId, jobOpeningId)))
    .orderBy(desc(hrmsApplications.appliedAt)).limit(limit);
}

/**
 * UAT S8: the HR inbox for one vacancy with the filters the UI sends. `stage` is an exact stage,
 * `q` a case-insensitive substring of the applicant name / application number; `total` ignores paging.
 */
export async function searchApplicationsForVacancy(
  tenantId: string, jobOpeningId: string,
  opts: { stage?: string | undefined; q?: string | undefined; limit: number; offset: number },
): Promise<{ rows: ApplicationRow[]; total: number }> {
  const conds = [eq(hrmsApplications.tenantId, tenantId), eq(hrmsApplications.jobOpeningId, jobOpeningId)];
  if (opts.stage) conds.push(eq(hrmsApplications.stage, opts.stage));
  if (opts.q) {
    const like = `%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(hrmsApplications.applicantName, like), ilike(hrmsApplications.applicationNo, like))!);
  }
  return scopedRead(async (tx) => {
    const rows = await tx.select().from(hrmsApplications).where(and(...conds))
      .orderBy(desc(hrmsApplications.appliedAt), hrmsApplications.id).limit(opts.limit).offset(opts.offset);
    const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(hrmsApplications).where(and(...conds));
    return { rows, total: Number(n) };
  });
}

/** Applications for a vacancy filtered to a set of ids (for bulk shortlist). */
export async function findApplicationsByIds(tenantId: string, jobOpeningId: string, ids: string[]): Promise<ApplicationRow[]> {
  if (ids.length === 0) return [];
  return scopedRead((tx) => findApplicationsByIdsTx(tx, tenantId, jobOpeningId, ids));
}

/** Tx-scoped variant of findApplicationsByIds -- see .claude/skills/16-production-readiness-audit.md section 1. */
export async function findApplicationsByIdsTx(tx: Writer, tenantId: string, jobOpeningId: string, ids: string[]): Promise<ApplicationRow[]> {
  if (ids.length === 0) return [];
  return (tx as typeof db).select().from(hrmsApplications)
    .where(and(
      eq(hrmsApplications.tenantId, tenantId),
      eq(hrmsApplications.jobOpeningId, jobOpeningId),
      inArray(hrmsApplications.id, ids),
    ));
}

export async function setScreening(
  tx: Writer, tenantId: string, id: string,
  patch: Partial<typeof hrmsApplications.$inferInsert>, expectedVersion: number,
): Promise<void> {
  const res = await tx.update(hrmsApplications)
    .set({ ...patch, version: sql`${hrmsApplications.version} + 1`, updatedAt: new Date() })
    .where(and(eq(hrmsApplications.tenantId, tenantId), eq(hrmsApplications.id, id), eq(hrmsApplications.version, expectedVersion)));
  // postgres-js reports affected rows as `.count` (drizzle's `.rowCount` is
  // undefined on this driver) — check both so the version guard actually fires.
  const changed = (res as { rowCount?: number; count?: number }).rowCount ?? (res as { count?: number }).count ?? 0;
  if (changed === 0) {
    throw new Error("VERSION_CONFLICT");
  }
}

/**
 * Atomically record a FIRST-TIME screening decision (R-RA-0111): the UPDATE
 * only takes effect if the application is STILL 'pending' at the expected
 * version, in the very statement that records the decision. Two genuinely
 * concurrent decisions on the same pending application both read 'pending'
 * and race this UPDATE; exactly one affects a row (this returns true for it)
 * -- the other affects zero rows (returns false), because by the time its
 * WHERE clause is evaluated under Postgres's row lock, the winner has already
 * committed and screening_decision is no longer 'pending'. That closes the
 * TOCTOU window a plain read-then-write, or a version-only guard (which never
 * inspects screening_decision -- see setScreening above), leaves open.
 *
 * The caller MUST treat a `false` return as "someone else already decided
 * this" and route it through the override flow -- never as a normal fresh
 * decision.
 */
export async function setScreeningIfPending(
  tx: Writer, tenantId: string, id: string,
  patch: Partial<typeof hrmsApplications.$inferInsert>, expectedVersion: number,
): Promise<boolean> {
  const res = await tx.update(hrmsApplications)
    .set({ ...patch, version: sql`${hrmsApplications.version} + 1`, updatedAt: new Date() })
    .where(and(
      eq(hrmsApplications.tenantId, tenantId),
      eq(hrmsApplications.id, id),
      eq(hrmsApplications.version, expectedVersion),
      eq(hrmsApplications.screeningDecision, "pending"),
    ));
  // postgres-js reports affected rows as `.count` (drizzle's `.rowCount` is
  // undefined on this driver) — same dual-check as setScreening above.
  const changed = (res as { rowCount?: number; count?: number }).rowCount ?? (res as { count?: number }).count ?? 0;
  return changed > 0;
}

/** Update screening decision without a version guard (bulk / idempotent auto-screen). */
export async function setScreeningById(
  tx: Writer, tenantId: string, id: string, patch: Partial<typeof hrmsApplications.$inferInsert>,
): Promise<void> {
  await tx.update(hrmsApplications)
    .set({ ...patch, version: sql`${hrmsApplications.version} + 1`, updatedAt: new Date() })
    .where(and(eq(hrmsApplications.tenantId, tenantId), eq(hrmsApplications.id, id)));
}

export async function insertEvent(
  tx: Writer,
  row: {
    tenantId: string; applicationId: string; jobOpeningId: string; action: string;
    decision?: string | null; reasonCode?: string | null; remarks?: string | null;
    isOverride?: boolean; actorId: string;
  },
): Promise<void> {
  await tx.insert(hrmsScreeningEvents).values({
    tenantId: row.tenantId, applicationId: row.applicationId, jobOpeningId: row.jobOpeningId,
    action: row.action, decision: row.decision ?? null, reasonCode: row.reasonCode ?? null,
    remarks: row.remarks ?? null, isOverride: row.isOverride ?? false, actorId: row.actorId,
  });
}

export async function listEvents(tenantId: string, applicationId: string): Promise<ScreeningEventRow[]> {
  return scopedRead((tx) => tx.select().from(hrmsScreeningEvents)
    .where(and(eq(hrmsScreeningEvents.tenantId, tenantId), eq(hrmsScreeningEvents.applicationId, applicationId)))
    .orderBy(hrmsScreeningEvents.createdAt));
}

/**
 * UAT W6-A: does this job opening exist in the tenant? (tenant-scoped read). The
 * screening routes check it before publishing so an unknown vacancy is a 404.
 */
export async function jobOpeningExists(tenantId: string, id: string): Promise<boolean> {
  return (await findJobOpeningByTenant(id, tenantId)) !== null;
}
