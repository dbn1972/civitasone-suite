import { eq, and, asc, desc, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { courtFeeSchedule, courtFeeAssessment, courtFeeAdjustment, courtFeePayment, courtFeeReceiptCounter } from "./schema.js";
import type { FeeScheduleRow, FeeAssessmentRow, FeeAdjustmentRow, FeePaymentRow } from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
export type { FeeScheduleRow, FeeAssessmentRow, FeeAdjustmentRow, FeePaymentRow };

// ─── Schedule ───────────────────────────────────────────────────────────────────

/** Serialise schedule writes per (tenant, fee type): closes the read-then-insert overlap race. */
export async function lockScheduleScopeTx(tx: { execute: typeof db.execute }, tenantId: string, feeType: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${tenantId}:fee-schedule:${feeType}`}))`);
}

export async function listSchedulesTx(tx: Writer, tenantId: string, f: { feeType?: string | undefined; includeInactive?: boolean | undefined } = {}): Promise<FeeScheduleRow[]> {
  return tx.select().from(courtFeeSchedule).where(and(
    eq(courtFeeSchedule.tenantId, tenantId),
    f.feeType ? eq(courtFeeSchedule.feeType, f.feeType) : undefined,
    f.includeInactive ? undefined : eq(courtFeeSchedule.active, true),
  )).orderBy(asc(courtFeeSchedule.feeType), asc(courtFeeSchedule.effectiveFrom));
}
export async function listSchedules(tenantId: string, f: { feeType?: string | undefined; includeInactive?: boolean | undefined } = {}): Promise<FeeScheduleRow[]> {
  return scopedRead((tx) => listSchedulesTx(tx, tenantId, f));
}
export async function getScheduleTx(tx: Writer, tenantId: string, id: string): Promise<FeeScheduleRow | undefined> {
  const rows = await tx.select().from(courtFeeSchedule).where(and(eq(courtFeeSchedule.tenantId, tenantId), eq(courtFeeSchedule.id, id))).limit(1);
  return rows[0];
}
export async function getSchedule(tenantId: string, id: string): Promise<FeeScheduleRow | undefined> {
  return scopedRead((tx) => getScheduleTx(tx, tenantId, id));
}
export async function insertSchedule(tx: Writer, row: typeof courtFeeSchedule.$inferInsert): Promise<void> {
  await tx.insert(courtFeeSchedule).values(row).onConflictDoNothing({ target: courtFeeSchedule.id });
}

// ─── Assessment ─────────────────────────────────────────────────────────────────

export async function getAssessmentTx(tx: Writer, tenantId: string, id: string): Promise<FeeAssessmentRow | undefined> {
  const rows = await tx.select().from(courtFeeAssessment).where(and(eq(courtFeeAssessment.tenantId, tenantId), eq(courtFeeAssessment.id, id))).limit(1);
  return rows[0];
}
/** Row-locks the assessment so concurrent payments/adjustments serialise (no overpayment race). */
export async function getAssessmentForUpdateTx(tx: Writer, tenantId: string, id: string): Promise<FeeAssessmentRow | undefined> {
  const rows = await tx.select().from(courtFeeAssessment)
    .where(and(eq(courtFeeAssessment.tenantId, tenantId), eq(courtFeeAssessment.id, id))).limit(1).for("update");
  return rows[0];
}
export async function getAssessment(tenantId: string, id: string): Promise<FeeAssessmentRow | undefined> {
  return scopedRead((tx) => getAssessmentTx(tx, tenantId, id));
}
export async function insertAssessment(tx: Writer, row: typeof courtFeeAssessment.$inferInsert): Promise<boolean> {
  const r = await tx.insert(courtFeeAssessment).values(row).onConflictDoNothing({ target: courtFeeAssessment.id }).returning({ id: courtFeeAssessment.id });
  return r.length > 0;
}
export async function listAssessments(
  tenantId: string, f: { caseId?: string | undefined; status?: string | undefined; courtId?: string | undefined; limit: number },
): Promise<FeeAssessmentRow[]> {
  return scopedRead((tx) => tx.select().from(courtFeeAssessment).where(and(
    eq(courtFeeAssessment.tenantId, tenantId),
    f.caseId ? eq(courtFeeAssessment.caseId, f.caseId) : undefined,
    f.status ? eq(courtFeeAssessment.status, f.status) : undefined,
    f.courtId ? eq(courtFeeAssessment.courtId, f.courtId) : undefined,
  )).orderBy(desc(courtFeeAssessment.createdAt)).limit(f.limit));
}

// ─── Adjustment ─────────────────────────────────────────────────────────────────

export async function getAdjustmentTx(tx: Writer, tenantId: string, id: string): Promise<FeeAdjustmentRow | undefined> {
  const rows = await tx.select().from(courtFeeAdjustment).where(and(eq(courtFeeAdjustment.tenantId, tenantId), eq(courtFeeAdjustment.id, id))).limit(1);
  return rows[0];
}
export async function getAdjustment(tenantId: string, id: string): Promise<FeeAdjustmentRow | undefined> {
  return scopedRead((tx) => getAdjustmentTx(tx, tenantId, id));
}
export async function insertAdjustment(tx: Writer, row: typeof courtFeeAdjustment.$inferInsert): Promise<void> {
  await tx.insert(courtFeeAdjustment).values(row).onConflictDoNothing({ target: courtFeeAdjustment.id });
}
export async function listAdjustments(tenantId: string, assessmentId: string): Promise<FeeAdjustmentRow[]> {
  return scopedRead((tx) => tx.select().from(courtFeeAdjustment)
    .where(and(eq(courtFeeAdjustment.tenantId, tenantId), eq(courtFeeAdjustment.assessmentId, assessmentId)))
    .orderBy(asc(courtFeeAdjustment.createdAt)));
}

// ─── Payment ────────────────────────────────────────────────────────────────────

export async function getPaymentTx(tx: Writer, tenantId: string, id: string): Promise<FeePaymentRow | undefined> {
  const rows = await tx.select().from(courtFeePayment).where(and(eq(courtFeePayment.tenantId, tenantId), eq(courtFeePayment.id, id))).limit(1);
  return rows[0];
}
export async function getPayment(tenantId: string, id: string): Promise<FeePaymentRow | undefined> {
  return scopedRead((tx) => getPaymentTx(tx, tenantId, id));
}
export async function getPaymentForUpdateTx(tx: Writer, tenantId: string, id: string): Promise<FeePaymentRow | undefined> {
  const rows = await tx.select().from(courtFeePayment)
    .where(and(eq(courtFeePayment.tenantId, tenantId), eq(courtFeePayment.id, id))).limit(1).for("update");
  return rows[0];
}
export async function insertPayment(tx: Writer, row: typeof courtFeePayment.$inferInsert): Promise<void> {
  await tx.insert(courtFeePayment).values(row);
}
export async function listPayments(tenantId: string, assessmentId: string): Promise<FeePaymentRow[]> {
  return scopedRead((tx) => tx.select().from(courtFeePayment)
    .where(and(eq(courtFeePayment.tenantId, tenantId), eq(courtFeePayment.assessmentId, assessmentId)))
    .orderBy(asc(courtFeePayment.paidAt)));
}

/** Allocate the next per-(tenant, fiscal-year) receipt sequence — atomic upsert inside the caller's tx. */
export async function nextReceiptSeqTx(tx: Writer, tenantId: string, fiscalYear: string): Promise<number> {
  const r = await tx.insert(courtFeeReceiptCounter)
    .values({ tenantId, fiscalYear, lastSeq: 1 })
    .onConflictDoUpdate({
      target: [courtFeeReceiptCounter.tenantId, courtFeeReceiptCounter.fiscalYear],
      set: { lastSeq: sql`${courtFeeReceiptCounter.lastSeq} + 1`, updatedAt: new Date() },
    })
    .returning({ seq: courtFeeReceiptCounter.lastSeq });
  return r[0]!.seq;
}
