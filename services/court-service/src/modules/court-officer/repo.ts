import { eq, and, asc, desc, ilike, or, isNull, gte, lte, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { courts } from "../court-registry/schema.js";
import { courtOfficer, courtOfficerAssignment } from "./schema.js";
import type { OfficerRow, AssignmentRow } from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
export type { OfficerRow, AssignmentRow };

export type HolderRow = { assignment: AssignmentRow; officer: { id: string; officerCode: string; fullName: string; designation: string; status: string } };

const officerBrief = {
  id: courtOfficer.id, officerCode: courtOfficer.officerCode, fullName: courtOfficer.fullName,
  designation: courtOfficer.designation, status: courtOfficer.status,
};

// ─── Officer master ─────────────────────────────────────────────────────────────

export async function getOfficerTx(tx: Writer, tenantId: string, id: string): Promise<OfficerRow | undefined> {
  const rows = await tx.select().from(courtOfficer).where(and(eq(courtOfficer.tenantId, tenantId), eq(courtOfficer.id, id))).limit(1);
  return rows[0];
}
/** Row-locks the officer: serialises every mapping write for one officer (overlap checks are race-free). */
export async function lockOfficerTx(tx: Writer, tenantId: string, id: string): Promise<OfficerRow | undefined> {
  const rows = await tx.select().from(courtOfficer)
    .where(and(eq(courtOfficer.tenantId, tenantId), eq(courtOfficer.id, id))).limit(1).for("update");
  return rows[0];
}
export async function getOfficer(tenantId: string, id: string): Promise<OfficerRow | undefined> {
  return scopedRead((tx) => getOfficerTx(tx, tenantId, id));
}
/** Returns true when a row was inserted (false = id already existed — idempotent replay). */
export async function insertOfficer(tx: Writer, row: typeof courtOfficer.$inferInsert): Promise<boolean> {
  const r = await tx.insert(courtOfficer).values(row).onConflictDoNothing().returning({ id: courtOfficer.id });
  return r.length > 0;
}

export async function listOfficers(
  tenantId: string, f: { status?: string | undefined; designation?: string | undefined; q?: string | undefined; limit: number; offset: number },
): Promise<OfficerRow[]> {
  const like = f.q ? `%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : undefined;
  return scopedRead((tx) => tx.select().from(courtOfficer).where(and(
    eq(courtOfficer.tenantId, tenantId),
    f.status ? eq(courtOfficer.status, f.status) : undefined,
    f.designation ? eq(courtOfficer.designation, f.designation) : undefined,
    like ? or(ilike(courtOfficer.fullName, like), ilike(courtOfficer.officerCode, like)) : undefined,
  )).orderBy(asc(courtOfficer.fullName), asc(courtOfficer.id)).limit(f.limit).offset(f.offset));
}

// ─── Assignments ────────────────────────────────────────────────────────────────

export async function getAssignmentTx(tx: Writer, tenantId: string, id: string): Promise<AssignmentRow | undefined> {
  const rows = await tx.select().from(courtOfficerAssignment)
    .where(and(eq(courtOfficerAssignment.tenantId, tenantId), eq(courtOfficerAssignment.id, id))).limit(1);
  return rows[0];
}
export async function getAssignment(tenantId: string, id: string): Promise<AssignmentRow | undefined> {
  return scopedRead((tx) => getAssignmentTx(tx, tenantId, id));
}
export async function insertAssignment(tx: Writer, row: typeof courtOfficerAssignment.$inferInsert): Promise<boolean> {
  const r = await tx.insert(courtOfficerAssignment).values(row).onConflictDoNothing().returning({ id: courtOfficerAssignment.id });
  return r.length > 0;
}

export async function listAssignmentsByOfficerTx(tx: Writer, tenantId: string, officerId: string): Promise<AssignmentRow[]> {
  return tx.select().from(courtOfficerAssignment)
    .where(and(eq(courtOfficerAssignment.tenantId, tenantId), eq(courtOfficerAssignment.officerId, officerId)))
    .orderBy(asc(courtOfficerAssignment.effectiveFrom), asc(courtOfficerAssignment.id));
}
export async function listAssignmentsByOfficer(tenantId: string, officerId: string): Promise<AssignmentRow[]> {
  return scopedRead((tx) => listAssignmentsByOfficerTx(tx, tenantId, officerId));
}

/** Not explicitly ended and not lapsed before `today` — used to refuse deactivating an officer in post. */
export async function countOpenAssignmentsTx(tx: Writer, tenantId: string, officerId: string, today: string): Promise<number> {
  const r = await tx.select({ n: sql<number>`count(*)::int` }).from(courtOfficerAssignment).where(and(
    eq(courtOfficerAssignment.tenantId, tenantId), eq(courtOfficerAssignment.officerId, officerId),
    isNull(courtOfficerAssignment.endedAt),
    or(isNull(courtOfficerAssignment.effectiveTo), gte(courtOfficerAssignment.effectiveTo, today)),
  ));
  return r[0]?.n ?? 0;
}

export async function courtExistsTx(tx: Writer, tenantId: string, courtId: string): Promise<boolean> {
  const r = await tx.select({ id: courts.id }).from(courts).where(and(eq(courts.tenantId, tenantId), eq(courts.id, courtId))).limit(1);
  return r.length > 0;
}

const activeOn = (asOf: string) => and(
  lte(courtOfficerAssignment.effectiveFrom, asOf),
  or(isNull(courtOfficerAssignment.effectiveTo), gte(courtOfficerAssignment.effectiveTo, asOf)),
);

/** All mappings of a court active on `asOf` (who held the court that day), with officer brief. */
export async function listHoldersTx(
  tx: Writer, tenantId: string, courtId: string, asOf: string,
  f: { designation?: string | undefined; assignmentType?: string | undefined } = {},
): Promise<HolderRow[]> {
  return tx.select({ assignment: courtOfficerAssignment, officer: officerBrief })
    .from(courtOfficerAssignment)
    .innerJoin(courtOfficer, and(eq(courtOfficer.id, courtOfficerAssignment.officerId), eq(courtOfficer.tenantId, courtOfficerAssignment.tenantId)))
    .where(and(
      eq(courtOfficerAssignment.tenantId, tenantId), eq(courtOfficerAssignment.courtId, courtId), activeOn(asOf),
      f.designation ? eq(courtOfficerAssignment.designation, f.designation) : undefined,
      f.assignmentType ? eq(courtOfficerAssignment.assignmentType, f.assignmentType) : undefined,
    ))
    .orderBy(asc(courtOfficerAssignment.effectiveFrom), asc(courtOfficerAssignment.id));
}
export async function listHolders(
  tenantId: string, courtId: string, asOf: string, f: { designation?: string | undefined; assignmentType?: string | undefined } = {},
): Promise<HolderRow[]> {
  return scopedRead((tx) => listHoldersTx(tx, tenantId, courtId, asOf, f));
}

/** Full mapping history of a court (every officer that ever held it), oldest first. */
export async function listCourtHistory(tenantId: string, courtId: string): Promise<HolderRow[]> {
  return scopedRead((tx) => tx.select({ assignment: courtOfficerAssignment, officer: officerBrief })
    .from(courtOfficerAssignment)
    .innerJoin(courtOfficer, and(eq(courtOfficer.id, courtOfficerAssignment.officerId), eq(courtOfficer.tenantId, courtOfficerAssignment.tenantId)))
    .where(and(eq(courtOfficerAssignment.tenantId, tenantId), eq(courtOfficerAssignment.courtId, courtId)))
    .orderBy(asc(courtOfficerAssignment.effectiveFrom), asc(courtOfficerAssignment.id)));
}

/** Active additional-charge / substitute / delegation mappings on `asOf` (optionally one court). */
export async function listActiveByType(
  tenantId: string, kind: string, asOf: string, courtId?: string,
): Promise<HolderRow[]> {
  return scopedRead((tx) => tx.select({ assignment: courtOfficerAssignment, officer: officerBrief })
    .from(courtOfficerAssignment)
    .innerJoin(courtOfficer, and(eq(courtOfficer.id, courtOfficerAssignment.officerId), eq(courtOfficer.tenantId, courtOfficerAssignment.tenantId)))
    .where(and(
      eq(courtOfficerAssignment.tenantId, tenantId), eq(courtOfficerAssignment.assignmentType, kind), activeOn(asOf),
      courtId ? eq(courtOfficerAssignment.courtId, courtId) : undefined,
    ))
    .orderBy(asc(courtOfficerAssignment.courtId), asc(courtOfficerAssignment.effectiveFrom), desc(courtOfficerAssignment.id)));
}

