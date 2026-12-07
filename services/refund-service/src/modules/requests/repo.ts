import { eq, and, sql, desc, inArray, notInArray } from "drizzle-orm";
import { scopedRead, type ScopedTx } from "../../shared/db.js";
import { refundRequests, type RefundRequestRow, type RefundRequestInsert } from "./schema.js";

/**
 * Cache key for the read-through GET /v1/refund/requests/:id cache (see
 * requests/routes.ts). Centralized here so every consumer that mutates a
 * request (this module's own, plus processing/ and reconciliation/, which
 * both import this repo as `reqRepo`) invalidates the exact same key the
 * route reads through.
 */
export function cacheKey(tenantId: string, id: string): string {
  return `refund:${tenantId}:request:${id}`;
}

export async function findById(id: string, tenantId: string): Promise<RefundRequestRow | null> {
  return scopedRead((tx) => findByIdQuery(tx, id, tenantId));
}

/** Same lookup, scoped to an existing transaction (see `findById`). Needed
 * by processing/consumer.ts's assertActionable, which must read the
 * request's CURRENT status from inside the same transaction that's about to
 * act on it (while holding lockForStatusChange) -- the plain `findById`
 * opens its own separate transaction/connection and would neither see
 * this transaction's own uncommitted state nor share its tenant context. */
export async function findByIdTx(tx: ScopedTx, id: string, tenantId: string): Promise<RefundRequestRow | null> {
  return findByIdQuery(tx, id, tenantId);
}

function findByIdQuery(tx: ScopedTx, id: string, tenantId: string) {
  return tx.select().from(refundRequests)
    .where(and(eq(refundRequests.id, id), eq(refundRequests.tenantId, tenantId)))
    .limit(1)
    .then((rows) => rows[0] ?? null);
}

export async function findByNumber(requestNumber: string, tenantId: string): Promise<RefundRequestRow | null> {
  const rows = await scopedRead((tx) =>
    tx.select().from(refundRequests)
      .where(and(eq(refundRequests.requestNumber, requestNumber), eq(refundRequests.tenantId, tenantId)))
      .limit(1),
  );
  return rows[0] ?? null;
}

export async function list(
  tenantId: string,
  opts: { status?: string | undefined; page?: number | undefined; pageSize?: number | undefined } = {},
): Promise<{ rows: RefundRequestRow[]; total: number }> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const offset = (page - 1) * pageSize;

  const conditions = [eq(refundRequests.tenantId, tenantId)];
  if (opts.status) conditions.push(eq(refundRequests.status, opts.status));

  const rows = await scopedRead((tx) =>
    tx.select().from(refundRequests)
      .where(and(...conditions))
      .orderBy(desc(refundRequests.createdAt))
      .limit(pageSize)
      .offset(offset),
  );

  const countResult = await scopedRead((tx) =>
    tx.select({ count: sql<number>`count(*)::int` }).from(refundRequests)
      .where(and(...conditions)),
  );

  return { rows, total: countResult[0]?.count ?? 0 };
}

export async function insertRequest(tx: ScopedTx, row: RefundRequestInsert): Promise<void> {
  await tx.insert(refundRequests).values(row);
}

/**
 * RACE-1: this WHERE clause used to be id+tenantId only, with no precondition
 * on the row's CURRENT status. That is a real gap, not a theoretical one: two
 * different action types (e.g. approve vs. reject, or approve vs. withdraw)
 * publish to two DIFFERENT command topics, and each topic runs its own
 * independent, unsynchronized poll loop (see SqsQueue.start in
 * services/queue-service/src/bus.ts, which pushes one pollTopic() per topic
 * with no ordering between them) — so two calls submitted a normal HTTP
 * round-trip apart, not nanoseconds apart, can both pass their own
 * route-level pre-check before either command is consumed, and this
 * function would previously apply whichever one's consumer happened to run
 * LAST, silently overwriting a legitimate rejection/withdrawal with a later
 * approval (or vice versa).
 *
 * `allowedFromStatuses` makes this an atomic compare-and-swap: the row only
 * updates if it is STILL in one of the states this transition is actually
 * valid from, checked via the returned row count exactly like
 * reconciliation/repo.ts's reconcile() already does for reconciledAt. Every
 * call site must pass this explicitly (no default) so a future new caller
 * can't accidentally skip the guard.
 */
export async function updateStatus(
  tx: ScopedTx,
  id: string,
  tenantId: string,
  status: string,
  updatedBy: string,
  allowedFromStatuses: string[],
): Promise<boolean> {
  const result = await tx.update(refundRequests)
    .set({
      status,
      updatedBy,
      updatedAt: new Date(),
      ...(status === "under_review" ? { submittedAt: new Date() } : {}),
      version: sql`${refundRequests.version} + 1`,
    })
    .where(and(
      eq(refundRequests.id, id),
      eq(refundRequests.tenantId, tenantId),
      inArray(refundRequests.status, allowedFromStatuses),
    ))
    .returning({ id: refundRequests.id });
  return result.length > 0;
}

/**
 * V4-C-05: next request number from refund.request_number_seq
 * (migrations/0004). Replaces `Date.now() % 999999`, which repeated every
 * ~16.7 minutes and collided against the global UNIQUE request_number. Call
 * inside the transaction that inserts the row.
 */
export async function nextRequestSeq(tx: ScopedTx): Promise<number> {
  const [row] = (await tx.execute(
    sql`SELECT nextval('"refund"."request_number_seq"')::bigint AS seq`,
  )) as unknown as Array<{ seq: number | string }>;
  return Number(row!.seq);
}

/**
 * DEF-15: the live (non-rejected/withdrawn/reversed) refund request already
 * occupying this original payment, if any. Mirrors the partial unique index
 * refund_requests_one_live_per_original_txn (migration 0006).
 */
export async function findLiveByOriginalRef(tx: ScopedTx, tenantId: string, ref: string): Promise<RefundRequestRow | null> {
  const rows = await tx.select().from(refundRequests)
    .where(and(
      eq(refundRequests.tenantId, tenantId),
      eq(refundRequests.originalTransactionRef, ref),
      notInArray(refundRequests.status, ["rejected", "withdrawn", "reversed"]),
    ))
    .limit(1);
  return rows[0] ?? null;
}

export async function findLiveByOriginalRefRead(tenantId: string, ref: string): Promise<RefundRequestRow | null> {
  return scopedRead((tx) => findLiveByOriginalRef(tx, tenantId, ref));
}
