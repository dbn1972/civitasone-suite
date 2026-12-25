import { eq, and, inArray, sql, desc, asc, gte, lte } from "drizzle-orm";
import { db, scopedRead} from "../../shared/db.js";
import { hrmsTrainings, hrmsNominations, type NominationRow } from "./schema.js";
import { trainingSessions } from "../training-admin/schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function getNomination(tenantId: string, id: string): Promise<NominationRow | undefined> {
  const rows = await scopedRead((tx) => tx.select().from(hrmsNominations).where(and(
    eq(hrmsNominations.id, id),
    eq(hrmsNominations.tenantId, tenantId),
  )).limit(1));
  return rows[0];
}

export async function getTraining(tenantId: string, id: string) {
  const rows = await scopedRead((tx) => tx.select().from(hrmsTrainings).where(and(
    eq(hrmsTrainings.id, id),
    eq(hrmsTrainings.tenantId, tenantId),
  )).limit(1));
  return rows[0];
}

/** Predecessor states from which a nomination may be completed (nominated -> approved -> completed). */
export const COMPLETABLE_NOMINATION_STATUSES = ["approved", "attended"] as const;

/**
 * Record completion of a training nomination. Guarded: only an open nomination
 * (status approved|attended) can be completed, so it is idempotent against
 * double-submits. Returns the updated row or null.
 */
export async function completeNomination(
  tx: Writer, tenantId: string, id: string, actorId: string,
  data: { completedDate: string; result: string; score: number | null; certificateRef: string | null },
): Promise<NominationRow | null> {
  const rows = await tx.update(hrmsNominations)
    .set({
      status: "completed",
      completedDate: data.completedDate,
      result: data.result,
      score: data.score,
      certificateRef: data.certificateRef,
      updatedBy: actorId,
      updatedAt: new Date(),
      version: sql`${hrmsNominations.version} + 1`,
    })
    .where(and(
      eq(hrmsNominations.id, id),
      eq(hrmsNominations.tenantId, tenantId),
      inArray(hrmsNominations.status, [...COMPLETABLE_NOMINATION_STATUSES]),
    ))
    .returning();
  return rows[0] ?? null;
}

export async function insertTraining(tx: Writer, row: typeof hrmsTrainings.$inferInsert): Promise<void> {
  await tx.insert(hrmsTrainings).values(row);
}

export async function insertNomination(tx: Writer, row: typeof hrmsNominations.$inferInsert): Promise<void> {
  await tx.insert(hrmsNominations).values(row);
}

/**
 * GAP-HR-TRAINING-01: hrms_nominations is unique on (tenant, training, employee),
 * so a second nomination for the same pair can only ever fail inside the queue
 * consumer -- after the caller was already told 202. The command checks this
 * first so the duplicate is a synchronous, explainable 409 instead.
 */
export async function findNominationByTrainingAndEmployee(
  tenantId: string, trainingId: string, employeeId: string,
): Promise<{ id: string; status: string } | undefined> {
  const rows = await scopedRead((tx) => tx
    .select({ id: hrmsNominations.id, status: hrmsNominations.status })
    .from(hrmsNominations)
    .where(and(
      eq(hrmsNominations.tenantId, tenantId),
      eq(hrmsNominations.trainingId, trainingId),
      eq(hrmsNominations.employeeId, employeeId),
    ))
    .limit(1));
  return rows[0];
}

/**
 * Programmes for a tenant, newest-relevant first: programmes that are upcoming or
 * ongoing (soonest start first) come before programmes that have ended or were
 * cancelled (most recently started first), then id for a total order so a LIMIT
 * is deterministic. "Ended" uses the IST calendar day, matching mapTrainingStatus().
 *
 * The optional [from, to] window is applied in SQL (overlap rule: the programme
 * ends on/after `from` and starts on/before `to`) BEFORE the LIMIT, so a
 * programme inside the window is never cut off by the row cap.
 */
export async function listTrainingsByTenant(
  tenantId: string,
  limit = 100,
  window?: { from?: string | undefined; to?: string | undefined },
) {
  const istToday = sql`(now() at time zone 'Asia/Kolkata')::date`;
  const ended = sql`(${hrmsTrainings.status} = 'cancelled' or ${hrmsTrainings.toDate} < ${istToday})`;
  return scopedRead((tx) => tx.select().from(hrmsTrainings)
    .where(and(
      eq(hrmsTrainings.tenantId, tenantId),
      window?.from ? gte(hrmsTrainings.toDate, window.from) : undefined,
      window?.to ? lte(hrmsTrainings.fromDate, window.to) : undefined,
    ))
    .orderBy(
      asc(sql`case when ${ended} then 1 else 0 end`),
      asc(sql`case when ${ended} then null else ${hrmsTrainings.fromDate} end`),
      desc(hrmsTrainings.fromDate),
      asc(hrmsTrainings.id),
    )
    .limit(limit));
}


export async function listNominationsForAdmin(tenantId: string, limit = 500): Promise<NominationRow[]> {
  return scopedRead((tx) => tx.select().from(hrmsNominations)
    .where(eq(hrmsNominations.tenantId, tenantId))
    .orderBy(desc(hrmsNominations.createdAt))
    .limit(limit));
}

/**
 * GAP-HR-TRAINING-NOMINATIONS-04: the real count of nominations for this
 * tenant, independent of listNominationsForAdmin's LIMIT 500 -- so the admin
 * page's "Total" stat (and its "showing latest 500 of N" banner when
 * truncated) reflect the actual number of rows, not the row cap.
 */
export async function countNominationsForAdmin(tenantId: string): Promise<number> {
  const rows = await scopedRead((tx) => tx
    .select({ count: sql<number>`count(*)::int` })
    .from(hrmsNominations)
    .where(eq(hrmsNominations.tenantId, tenantId)));
  return rows[0]?.count ?? 0;
}

export async function listCompletedNominationsForAdmin(tenantId: string, limit = 500): Promise<NominationRow[]> {
  return scopedRead((tx) => tx.select().from(hrmsNominations)
    .where(and(eq(hrmsNominations.tenantId, tenantId), eq(hrmsNominations.status, "completed")))
    .orderBy(desc(hrmsNominations.updatedAt))
    .limit(limit));
}

/**
 * GAP-HR-TRAINING-FEEDBACK-04: the real number of completed nominations for the
 * tenant, independent of listCompletedNominationsForAdmin's LIMIT 500 -- the
 * feedback endpoint used to report `total: data.length` (== the cap), so its
 * "Showing latest 500 of N" notice always read N = 500.
 */
export async function countCompletedNominationsForAdmin(tenantId: string): Promise<number> {
  const rows = await scopedRead((tx) => tx
    .select({ count: sql<number>`count(*)::int` })
    .from(hrmsNominations)
    .where(and(eq(hrmsNominations.tenantId, tenantId), eq(hrmsNominations.status, "completed"))));
  return rows[0]?.count ?? 0;
}

export async function countNominationsByTraining(tenantId: string, trainingIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (trainingIds.length === 0) return counts;
  const rows = await scopedRead((tx) => tx
    .select({
      trainingId: hrmsNominations.trainingId,
      count: sql<number>`count(*)::int`,
    })
    .from(hrmsNominations)
    .where(and(eq(hrmsNominations.tenantId, tenantId), inArray(hrmsNominations.trainingId, trainingIds)))
    .groupBy(hrmsNominations.trainingId));
  for (const row of rows) counts.set(row.trainingId, row.count);
  return counts;
}


/**
 * SVC-121/122 -- a single employee's training nominations for the caller tenant,
 * with the linked training and (optional) session. Read inside scopedRead so the
 * tenant GUC is set and RLS enforces isolation (not merely the WHERE clause).
 */
export interface EmployeeNominationRow {
  id: string;
  status: string;
  trainingId: string;
  trainingTitle: string | null;
  trainingFromDate: string | null;
  trainingToDate: string | null;
  trainingVenue: string | null;
  sessionId: string | null;
  sessionTitle: string | null;
  sessionDate: string | null;
  waitlistPosition: number | null;
  result: string | null;
  score: number | null;
  completedDate: string | null;
  createdAt: Date;
}

export async function listNominationsByEmployee(
  tenantId: string, employeeId: string, limit = 100,
): Promise<EmployeeNominationRow[]> {
  return scopedRead((tx) => tx
    .select({
      id: hrmsNominations.id,
      status: hrmsNominations.status,
      trainingId: hrmsNominations.trainingId,
      trainingTitle: hrmsTrainings.title,
      trainingFromDate: hrmsTrainings.fromDate,
      trainingToDate: hrmsTrainings.toDate,
      trainingVenue: hrmsTrainings.venue,
      sessionId: hrmsNominations.sessionId,
      sessionTitle: trainingSessions.title,
      sessionDate: trainingSessions.sessionDate,
      waitlistPosition: hrmsNominations.waitlistPosition,
      result: hrmsNominations.result,
      score: hrmsNominations.score,
      completedDate: hrmsNominations.completedDate,
      createdAt: hrmsNominations.createdAt,
    })
    .from(hrmsNominations)
    .leftJoin(hrmsTrainings, eq(hrmsTrainings.id, hrmsNominations.trainingId))
    .leftJoin(trainingSessions, eq(trainingSessions.id, hrmsNominations.sessionId))
    .where(and(
      eq(hrmsNominations.tenantId, tenantId),
      eq(hrmsNominations.employeeId, employeeId),
    ))
    .limit(limit)) as Promise<EmployeeNominationRow[]>;
}
