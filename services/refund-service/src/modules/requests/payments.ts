import { and, eq } from "drizzle-orm";
import type { ScopedTx } from "../../shared/db.js";
import { scopedRead } from "../../shared/db.js";
import { originalPayments, type OriginalPaymentRow } from "./schema.js";


export async function upsertPayment(
  tx: ScopedTx,
  row: { tenantId: string; receiptId: string; amountMinor: bigint; channel?: string | null; assesseeId?: string | null },
): Promise<void> {
  // A receipt's amount is immutable once captured: first write wins, redeliveries are no-ops.
  await tx.insert(originalPayments).values({
    tenantId: row.tenantId,
    receiptId: row.receiptId,
    amountMinor: row.amountMinor,
    channel: row.channel ?? null,
    assesseeId: row.assesseeId ?? null,
  }).onConflictDoNothing();
}

export async function findPayment(tenantId: string, receiptId: string): Promise<OriginalPaymentRow | null> {
  const rows = await scopedRead((tx) =>
    tx.select().from(originalPayments)
      .where(and(eq(originalPayments.tenantId, tenantId), eq(originalPayments.receiptId, receiptId)))
      .limit(1),
  );
  return rows[0] ?? null;
}

/**
 * Same lookup inside the create transaction, taking a row lock so two
 * concurrent create commands for one payment serialise (the partial unique
 * index on refund_requests is the hard backstop behind this lock).
 */
export async function lockPaymentTx(tx: ScopedTx, tenantId: string, receiptId: string): Promise<OriginalPaymentRow | null> {
  const rows = await tx.select().from(originalPayments)
    .where(and(eq(originalPayments.tenantId, tenantId), eq(originalPayments.receiptId, receiptId)))
    .limit(1)
    .for("update");
  return rows[0] ?? null;
}
