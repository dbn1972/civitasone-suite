import { eq, and, sql, desc } from "drizzle-orm";
import { scopedRead, type ScopedTx } from "../../shared/db.js";
import {
  tradeApplications, tradeApplicationEvents,
  type TradeApplicationRow, type TradeApplicationInsert,
  type TradeApplicationEventRow, type TradeApplicationEventInsert,
} from "./schema.js";

/**
 * GAP-MUNICIPAL-SERVICEKEY-APPLICATIONS-DETAIL-02: append a timeline event in
 * the SAME tx as the status transition that produced it.
 */
export async function insertEvent(tx: ScopedTx, row: TradeApplicationEventInsert): Promise<void> {
  await tx.insert(tradeApplicationEvents).values(row);
}

/** List an application's timeline (oldest → newest) for the officer History card. */
export async function listHistory(applicationId: string, tenantId: string): Promise<TradeApplicationEventRow[]> {
  return scopedRead((tx) =>
    tx.select().from(tradeApplicationEvents)
      .where(and(eq(tradeApplicationEvents.applicationId, applicationId), eq(tradeApplicationEvents.tenantId, tenantId)))
      .orderBy(tradeApplicationEvents.createdAt),
  );
}

export async function findById(id: string, tenantId: string): Promise<TradeApplicationRow | null> {
  const rows = await scopedRead((tx) =>
    tx.select().from(tradeApplications)
      .where(and(eq(tradeApplications.id, id), eq(tradeApplications.tenantId, tenantId)))
      .limit(1),
  );
  return rows[0] ?? null;
}

export async function findByNumber(applicationNumber: string, tenantId: string): Promise<TradeApplicationRow | null> {
  const rows = await scopedRead((tx) =>
    tx.select().from(tradeApplications)
      .where(and(eq(tradeApplications.applicationNumber, applicationNumber), eq(tradeApplications.tenantId, tenantId)))
      .limit(1),
  );
  return rows[0] ?? null;
}

export async function list(
  tenantId: string,
  opts: { status?: string | undefined; page?: number | undefined; pageSize?: number | undefined } = {},
): Promise<{ rows: TradeApplicationRow[]; total: number }> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const offset = (page - 1) * pageSize;
  const conditions = [eq(tradeApplications.tenantId, tenantId)];
  if (opts.status) conditions.push(eq(tradeApplications.status, opts.status));

  const rows = await scopedRead((tx) =>
    tx.select().from(tradeApplications)
      .where(and(...conditions))
      .orderBy(desc(tradeApplications.createdAt))
      .limit(pageSize)
      .offset(offset),
  );
  const countResult = await scopedRead((tx) =>
    tx.select({ count: sql<number>`count(*)::int` }).from(tradeApplications)
      .where(and(...conditions)),
  );
  return { rows, total: countResult[0]?.count ?? 0 };
}

export async function insertApplication(tx: ScopedTx, row: TradeApplicationInsert): Promise<void> {
  await tx.insert(tradeApplications).values(row);
}

export async function updateStatus(
  tx: ScopedTx,
  id: string,
  tenantId: string,
  status: string,
  updatedBy: string,
): Promise<boolean> {
  const result = await tx.update(tradeApplications)
    .set({
      status,
      updatedBy,
      updatedAt: new Date(),
      ...(status === "submitted" ? { submittedAt: new Date() } : {}),
      version: sql`${tradeApplications.version} + 1`,
    })
    .where(and(eq(tradeApplications.id, id), eq(tradeApplications.tenantId, tenantId)))
    .returning({ id: tradeApplications.id });
  return result.length > 0;
}

/**
 * DEF-02: record a user-typed payment reference as an UNVERIFIED claim. Moves the
 * fee to `pending_confirmation`; it never sets fee_paid. No-op once paid.
 */
export async function claimFeePayment(
  tx: ScopedTx,
  id: string,
  tenantId: string,
  claimedRef: string,
  updatedBy: string,
): Promise<boolean> {
  const result = await tx.update(tradeApplications)
    .set({
      feePaymentStatus: "pending_confirmation",
      feeClaimedRef: claimedRef,
      updatedBy,
      updatedAt: new Date(),
      version: sql`${tradeApplications.version} + 1`,
    })
    .where(and(
      eq(tradeApplications.id, id),
      eq(tradeApplications.tenantId, tenantId),
      eq(tradeApplications.feePaid, false),
    ))
    .returning({ id: tradeApplications.id });
  return result.length > 0;
}

export type FeeConfirmResult = "confirmed" | "already_paid" | "amount_mismatch" | "not_found";

/**
 * DEF-02: the ONLY path that sets fee_paid = true. Called from the
 * finance.payment.confirmed consumer. The confirmed amount must equal the fee
 * the server computed; a mismatch leaves the fee unpaid.
 */
export async function confirmFeePayment(
  tx: ScopedTx,
  id: string,
  tenantId: string,
  confirmedAmountMinor: bigint,
  confirmedRef: string,
  updatedBy: string,
): Promise<FeeConfirmResult> {
  const updated = await tx.update(tradeApplications)
    .set({
      feePaid: true,
      feePaymentStatus: "paid",
      feeTransactionId: confirmedRef,
      updatedBy,
      updatedAt: new Date(),
      version: sql`${tradeApplications.version} + 1`,
    })
    .where(and(
      eq(tradeApplications.id, id),
      eq(tradeApplications.tenantId, tenantId),
      eq(tradeApplications.feePaid, false),
      eq(tradeApplications.feeMinor, confirmedAmountMinor),
    ))
    .returning({ id: tradeApplications.id });
  if (updated.length > 0) return "confirmed";
  const rows = await tx.select({ feePaid: tradeApplications.feePaid })
    .from(tradeApplications)
    .where(and(eq(tradeApplications.id, id), eq(tradeApplications.tenantId, tenantId)))
    .limit(1);
  if (!rows[0]) return "not_found";
  return rows[0].feePaid ? "already_paid" : "amount_mismatch";
}

/**
 * V4-C-04: next applicationNumber sequence value from trade.application_number_seq
 * (migrations/0006). Replaces crypto.randomInt(1, 999999), which collided
 * (birthday paradox) against the global UNIQUE column. Call inside the
 * transaction that inserts the row.
 */
export async function nextApplicationSeq(tx: ScopedTx): Promise<number> {
  const [row] = (await tx.execute(
    sql`SELECT nextval('"trade"."application_number_seq"')::bigint AS seq`,
  )) as unknown as Array<{ seq: number | string }>;
  return Number(row!.seq);
}
