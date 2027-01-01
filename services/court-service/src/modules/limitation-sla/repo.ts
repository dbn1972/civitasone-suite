import { eq, and, desc, asc, inArray, isNotNull, ne, lt, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { cases } from "../case-registry/schema.js";
import { orders } from "../order/schema.js";
import { limitationClock, delayCondonation, slaTracker, reservedOrder } from "./schema.js";
import type { LimitationClockRow, DelayCondonationRow, SlaTrackerRow, ReservedOrderRow } from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
export type { LimitationClockRow, DelayCondonationRow, SlaTrackerRow, ReservedOrderRow };

// ─── Case / order lookups (read-only helpers for the engine) ────────────────────

export type CaseCore = { id: string; caseType: string | null; courtId: string | null; filingDate: string | null; status: string; version: number };

export async function getCaseCore(tx: Writer, tenantId: string, caseId: string): Promise<CaseCore | undefined> {
  const rows = await tx.select({
    id: cases.id, caseType: cases.caseType, courtId: cases.courtId, filingDate: cases.filingDate, status: cases.status, version: cases.version,
  }).from(cases).where(and(eq(cases.tenantId, tenantId), eq(cases.id, caseId))).limit(1);
  return rows[0];
}

/**
 * Date of the latest non-draft, non-recalled order on the case (the order an appeal/
 * revision/review is taken against). Undefined when the case has no dated order.
 */
export async function getLatestOrderDate(tx: Writer, tenantId: string, caseId: string): Promise<string | undefined> {
  const rows = await tx.select({ orderDate: orders.orderDate }).from(orders)
    .where(and(
      eq(orders.tenantId, tenantId), eq(orders.caseId, caseId),
      isNotNull(orders.orderDate), ne(orders.status, "draft"), ne(orders.status, "recalled"),
    ))
    .orderBy(desc(orders.orderDate)).limit(1);
  return rows[0]?.orderDate ?? undefined;
}

/** Summary column kept in step with sla_tracker.target_date (no version bump: derived data). */
export async function setCaseTargetDisposal(tx: Writer, tenantId: string, caseId: string, target: string): Promise<void> {
  await tx.update(cases).set({ targetDisposalDate: target }).where(and(eq(cases.tenantId, tenantId), eq(cases.id, caseId)));
}

// ─── limitation_clock ───────────────────────────────────────────────────────────

export async function insertClock(tx: Writer, row: typeof limitationClock.$inferInsert): Promise<void> {
  await tx.insert(limitationClock).values(row).onConflictDoNothing({ target: limitationClock.id });
}

export async function getClockByCaseKind(tx: Writer, tenantId: string, caseId: string, kind: string): Promise<LimitationClockRow | undefined> {
  const rows = await tx.select().from(limitationClock).where(and(
    eq(limitationClock.tenantId, tenantId), eq(limitationClock.caseId, caseId), eq(limitationClock.triggerKind, kind),
  )).limit(1);
  return rows[0];
}

export async function getClockById(tx: Writer, tenantId: string, id: string): Promise<LimitationClockRow | undefined> {
  const rows = await tx.select().from(limitationClock)
    .where(and(eq(limitationClock.tenantId, tenantId), eq(limitationClock.id, id))).limit(1);
  return rows[0];
}

export async function listClocksByCase(tenantId: string, caseId: string): Promise<LimitationClockRow[]> {
  return scopedRead((tx) => tx.select().from(limitationClock)
    .where(and(eq(limitationClock.tenantId, tenantId), eq(limitationClock.caseId, caseId)))
    .orderBy(asc(limitationClock.dueDate)));
}

export async function getClock(tenantId: string, id: string): Promise<LimitationClockRow | undefined> {
  return scopedRead((tx) => getClockById(tx, tenantId, id));
}

export async function listSweepableClocks(tx: Writer, tenantId: string, limit: number): Promise<LimitationClockRow[]> {
  return tx.select().from(limitationClock)
    .where(and(eq(limitationClock.tenantId, tenantId), inArray(limitationClock.status, ["running", "condoned"])))
    .orderBy(asc(limitationClock.dueDate)).limit(limit);
}

// ─── delay_condonation ──────────────────────────────────────────────────────────

export async function insertCondonation(tx: Writer, row: typeof delayCondonation.$inferInsert): Promise<void> {
  await tx.insert(delayCondonation).values(row).onConflictDoNothing({ target: delayCondonation.id });
}

export async function getCondonationById(tx: Writer, tenantId: string, id: string): Promise<DelayCondonationRow | undefined> {
  const rows = await tx.select().from(delayCondonation)
    .where(and(eq(delayCondonation.tenantId, tenantId), eq(delayCondonation.id, id))).limit(1);
  return rows[0];
}

export async function getCondonation(tenantId: string, id: string): Promise<DelayCondonationRow | undefined> {
  return scopedRead((tx) => getCondonationById(tx, tenantId, id));
}

export async function listCondonationsByCaseTx(tx: Writer, tenantId: string, caseId: string): Promise<DelayCondonationRow[]> {
  return tx.select().from(delayCondonation)
    .where(and(eq(delayCondonation.tenantId, tenantId), eq(delayCondonation.caseId, caseId)))
    .orderBy(desc(delayCondonation.createdAt));
}

export async function listCondonationsByCase(tenantId: string, caseId: string): Promise<DelayCondonationRow[]> {
  return scopedRead((tx) => listCondonationsByCaseTx(tx, tenantId, caseId));
}

// ─── sla_tracker ────────────────────────────────────────────────────────────────

export async function insertSla(tx: Writer, row: typeof slaTracker.$inferInsert): Promise<void> {
  await tx.insert(slaTracker).values(row).onConflictDoNothing({ target: slaTracker.id });
}

export async function getSlaByCaseKind(tx: Writer, tenantId: string, caseId: string, kind: string): Promise<SlaTrackerRow | undefined> {
  const rows = await tx.select().from(slaTracker).where(and(
    eq(slaTracker.tenantId, tenantId), eq(slaTracker.caseId, caseId), eq(slaTracker.slaKind, kind),
  )).limit(1);
  return rows[0];
}

export async function listSlaByCase(tenantId: string, caseId: string): Promise<SlaTrackerRow[]> {
  return scopedRead((tx) => tx.select().from(slaTracker)
    .where(and(eq(slaTracker.tenantId, tenantId), eq(slaTracker.caseId, caseId))));
}

export async function listSweepableSla(tx: Writer, tenantId: string, limit: number): Promise<SlaTrackerRow[]> {
  return tx.select().from(slaTracker)
    .where(and(eq(slaTracker.tenantId, tenantId), eq(slaTracker.status, "running")))
    .orderBy(asc(slaTracker.targetDate)).limit(limit);
}

// ─── reserved_order ─────────────────────────────────────────────────────────────

export async function insertReserved(tx: Writer, row: typeof reservedOrder.$inferInsert): Promise<void> {
  // The partial unique index (one OPEN reservation per case) also makes a duplicate a no-op.
  await tx.insert(reservedOrder).values(row).onConflictDoNothing();
}

export async function getOpenReservedByCase(tx: Writer, tenantId: string, caseId: string): Promise<ReservedOrderRow | undefined> {
  const rows = await tx.select().from(reservedOrder).where(and(
    eq(reservedOrder.tenantId, tenantId), eq(reservedOrder.caseId, caseId),
    inArray(reservedOrder.status, ["reserved", "overdue", "extended"]),
  )).limit(1);
  return rows[0];
}

export async function getReservedById(tx: Writer, tenantId: string, id: string): Promise<ReservedOrderRow | undefined> {
  const rows = await tx.select().from(reservedOrder)
    .where(and(eq(reservedOrder.tenantId, tenantId), eq(reservedOrder.id, id))).limit(1);
  return rows[0];
}

export async function getReserved(tenantId: string, id: string): Promise<ReservedOrderRow | undefined> {
  return scopedRead((tx) => getReservedById(tx, tenantId, id));
}

export async function listReservedByCase(tenantId: string, caseId: string): Promise<ReservedOrderRow[]> {
  return scopedRead((tx) => tx.select().from(reservedOrder)
    .where(and(eq(reservedOrder.tenantId, tenantId), eq(reservedOrder.caseId, caseId)))
    .orderBy(desc(reservedOrder.reservedOn)));
}

/** Open reservations whose expected date is strictly before `asOf` (read-side overdue list). */
export async function listOverdueReserved(tenantId: string, asOf: string, limit: number): Promise<ReservedOrderRow[]> {
  return scopedRead((tx) => tx.select().from(reservedOrder)
    .where(and(
      eq(reservedOrder.tenantId, tenantId),
      inArray(reservedOrder.status, ["reserved", "overdue", "extended"]),
      lt(reservedOrder.expectedPronouncementDate, sql`${asOf}::date`),
    ))
    .orderBy(asc(reservedOrder.expectedPronouncementDate)).limit(limit));
}

export async function listSweepableReserved(tx: Writer, tenantId: string, limit: number): Promise<ReservedOrderRow[]> {
  return tx.select().from(reservedOrder)
    .where(and(eq(reservedOrder.tenantId, tenantId), inArray(reservedOrder.status, ["reserved", "extended"])))
    .orderBy(asc(reservedOrder.expectedPronouncementDate)).limit(limit);
}
