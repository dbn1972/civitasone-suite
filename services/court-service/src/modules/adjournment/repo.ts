import { eq, and, desc, asc, inArray, ne, isNull, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { cases } from "../case-registry/schema.js";
import { hearings } from "../hearing/schema.js";
import { slaTracker, limitationClock, reservedOrder } from "../limitation-sla/schema.js";
import { adjournment, type AdjournmentRow, type AdjournmentInsert } from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
export type { AdjournmentRow };

// ─── Read-only lookups of sibling modules (never mutated here) ──────────────────

export type HearingRef = { id: string; caseId: string; status: string; scheduledDate: Date | null };

export async function getHearingRefTx(tx: Writer, tenantId: string, hearingId: string): Promise<HearingRef | undefined> {
  const rows = await tx.select({
    id: hearings.id, caseId: hearings.caseId, status: hearings.status, scheduledDate: hearings.scheduledDate,
  }).from(hearings).where(and(eq(hearings.tenantId, tenantId), eq(hearings.id, hearingId))).limit(1);
  return rows[0];
}

export type CaseRef = { id: string; caseType: string | null; filingDate: string | null; status: string };

export async function getCaseRefTx(tx: Writer, tenantId: string, caseId: string): Promise<CaseRef | undefined> {
  const rows = await tx.select({
    id: cases.id, caseType: cases.caseType, filingDate: cases.filingDate, status: cases.status,
  }).from(cases).where(and(eq(cases.tenantId, tenantId), eq(cases.id, caseId))).limit(1);
  return rows[0];
}

export async function getDisposalSlaTx(tx: Writer, tenantId: string, caseId: string): Promise<{ targetDate: string; status: string } | undefined> {
  const rows = await tx.select({ targetDate: slaTracker.targetDate, status: slaTracker.status }).from(slaTracker)
    .where(and(eq(slaTracker.tenantId, tenantId), eq(slaTracker.caseId, caseId), eq(slaTracker.slaKind, "disposal"))).limit(1);
  return rows[0];
}

/** Earliest due date among the case's still-live limitation clocks (running | condoned). */
export async function getNearestLimitationDueTx(tx: Writer, tenantId: string, caseId: string): Promise<string | null> {
  const rows = await tx.select({ dueDate: limitationClock.dueDate }).from(limitationClock)
    .where(and(
      eq(limitationClock.tenantId, tenantId), eq(limitationClock.caseId, caseId),
      inArray(limitationClock.status, ["running", "condoned"]),
    )).orderBy(asc(limitationClock.dueDate)).limit(1);
  return rows[0]?.dueDate ?? null;
}

/** `reserved_on` of the case's open reserved order (reserved|overdue|extended), if any. */
export async function getOpenReservedOnTx(tx: Writer, tenantId: string, caseId: string): Promise<string | null> {
  const rows = await tx.select({ reservedOn: reservedOrder.reservedOn }).from(reservedOrder)
    .where(and(
      eq(reservedOrder.tenantId, tenantId), eq(reservedOrder.caseId, caseId),
      inArray(reservedOrder.status, ["reserved", "overdue", "extended"]),
    )).limit(1);
  return rows[0]?.reservedOn ?? null;
}

// ─── adjournment ────────────────────────────────────────────────────────────────

export async function insertAdjournmentTx(tx: Writer, row: AdjournmentInsert): Promise<void> {
  await tx.insert(adjournment).values(row).onConflictDoNothing({ target: adjournment.id });
}

export async function getAdjournmentByIdTx(tx: Writer, tenantId: string, id: string): Promise<AdjournmentRow | undefined> {
  const rows = await tx.select().from(adjournment)
    .where(and(eq(adjournment.tenantId, tenantId), eq(adjournment.id, id))).limit(1);
  return rows[0];
}

export async function getAdjournment(tenantId: string, id: string): Promise<AdjournmentRow | undefined> {
  return scopedRead((tx) => getAdjournmentByIdTx(tx, tenantId, id));
}

export async function countByHearingTx(tx: Writer, tenantId: string, hearingId: string): Promise<number> {
  const rows = await tx.select({ n: sql<number>`count(*)::int` }).from(adjournment)
    .where(and(eq(adjournment.tenantId, tenantId), eq(adjournment.hearingId, hearingId)));
  return rows[0]?.n ?? 0;
}

export async function hasOpenForHearingTx(tx: Writer, tenantId: string, hearingId: string): Promise<boolean> {
  const rows = await tx.select({ id: adjournment.id }).from(adjournment).where(and(
    eq(adjournment.tenantId, tenantId), eq(adjournment.hearingId, hearingId), eq(adjournment.status, "requested"),
  )).limit(1);
  return rows.length > 0;
}

export async function countApprovedByCaseTx(tx: Writer, tenantId: string, caseId: string, excludeId?: string): Promise<number> {
  const preds = [eq(adjournment.tenantId, tenantId), eq(adjournment.caseId, caseId), eq(adjournment.status, "approved")];
  if (excludeId) preds.push(ne(adjournment.id, excludeId));
  const rows = await tx.select({ n: sql<number>`count(*)::int` }).from(adjournment).where(and(...preds));
  return rows[0]?.n ?? 0;
}

/**
 * Non-rejected adjournments sought by the SAME requester on the case, excluding `excludeId`.
 * A requester is the named party when `requestingPartyId` is given, else the requester kind.
 */
export async function countRequesterOnCaseTx(
  tx: Writer, tenantId: string, caseId: string,
  requester: { partyId: string | null; kind: string }, excludeId?: string,
): Promise<number> {
  const preds = [eq(adjournment.tenantId, tenantId), eq(adjournment.caseId, caseId), ne(adjournment.status, "rejected")];
  if (requester.partyId) preds.push(eq(adjournment.requestingPartyId, requester.partyId));
  else preds.push(isNull(adjournment.requestingPartyId), eq(adjournment.requestedByKind, requester.kind));
  if (excludeId) preds.push(ne(adjournment.id, excludeId));
  const rows = await tx.select({ n: sql<number>`count(*)::int` }).from(adjournment).where(and(...preds));
  return rows[0]?.n ?? 0;
}

export async function listByCase(tenantId: string, caseId: string): Promise<AdjournmentRow[]> {
  return scopedRead((tx) => tx.select().from(adjournment)
    .where(and(eq(adjournment.tenantId, tenantId), eq(adjournment.caseId, caseId)))
    .orderBy(asc(adjournment.requestDate), asc(adjournment.createdAt)));
}

export type ListFilter = { status?: string | undefined; requestedByKind?: string | undefined; caseId?: string | undefined; hearingId?: string | undefined; limit: number };

export async function listAdjournments(tenantId: string, f: ListFilter): Promise<AdjournmentRow[]> {
  const preds = [eq(adjournment.tenantId, tenantId)];
  if (f.status) preds.push(eq(adjournment.status, f.status));
  if (f.requestedByKind) preds.push(eq(adjournment.requestedByKind, f.requestedByKind));
  if (f.caseId) preds.push(eq(adjournment.caseId, f.caseId));
  if (f.hearingId) preds.push(eq(adjournment.hearingId, f.hearingId));
  return scopedRead((tx) => tx.select().from(adjournment).where(and(...preds))
    .orderBy(desc(adjournment.requestDate), desc(adjournment.createdAt)).limit(f.limit));
}
