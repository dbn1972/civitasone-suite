import { and, eq, ne, or, isNull, isNotNull, sql, inArray, notInArray, desc } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db, scopedRead } from "../../shared/db.js";
import { financeHeads } from "../budget/schema.js";
import { financeBills, financeBankAccounts, financePayments, financePaymentEvents, financeAdvances, financeUC, financeGrnMatch, type BillRow, type BillInsert, type PaymentRow, type PaymentInsert, type AdvanceRow, type AdvanceInsert, type UCRow, type UCInsert, type GrnMatchRow } from "./schema.js";
import { syncBill } from "../../shared/global-search.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
type Exec = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * UAT P2 (A7): bills on these heads that are passed (booked in the GL at pass) and not yet paid -- the ones whose
 * net is still in the allocation's committed amount. Read-only; budget monitoring uses it to count a booked bill
 * once (as expended) instead of also as committed.
 */
export async function listPassedUnpaidBillsForHeads(tenantId: string, headIds: readonly string[]) {
  const unique = [...new Set(headIds)];
  if (unique.length === 0) return [];
  return scopedRead((tx) => tx.select({
    id: financeBills.id, headId: financeBills.headId, netMinor: financeBills.netMinor,
    billDate: financeBills.billDate, createdAt: financeBills.createdAt,
  })
    .from(financeBills)
    .where(and(eq(financeBills.tenantId, tenantId), inArray(financeBills.headId, unique), eq(financeBills.status, "passed"))));
}

// ── R5: AP three-way-match read-model (populated from procurement.grn.accepted) ─

/** Upsert the authoritative PO + GRN(accepted) values for a GRN (keyed by tenant+grnRef). */
export async function upsertGrnMatch(
  tx: Exec,
  m: { tenantId: string; grnRef: string; poRef: string; vendorId: string; poAmountMinor: bigint; grnAmountMinor: bigint },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO payments.finance_grn_match
      (tenant_id, grn_ref, po_ref, vendor_id, po_amount_minor, grn_amount_minor)
    VALUES (${m.tenantId}::uuid, ${m.grnRef}, ${m.poRef}, ${m.vendorId}::uuid,
            ${m.poAmountMinor.toString()}::bigint, ${m.grnAmountMinor.toString()}::bigint)
    ON CONFLICT (tenant_id, grn_ref) DO UPDATE SET
      po_ref           = EXCLUDED.po_ref,
      vendor_id        = EXCLUDED.vendor_id,
      po_amount_minor  = EXCLUDED.po_amount_minor,
      grn_amount_minor = EXCLUDED.grn_amount_minor,
      updated_at       = now()
  `);
}

export async function findGrnMatch(tx: Writer, tenantId: string, grnRef: string): Promise<GrnMatchRow | null> {
  const rows = await (tx as typeof db).select().from(financeGrnMatch)
    .where(and(eq(financeGrnMatch.tenantId, tenantId), eq(financeGrnMatch.grnRef, grnRef)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findBillById(id: string): Promise<BillRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeBills).where(eq(financeBills.id, id)).limit(1));
  return rows[0] ?? null;
}

/** R15: tenant-scoped bill read — no row from another tenant can be returned. */
export async function findBillByIdAndTenant(id: string, tenantId: string): Promise<BillRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeBills)
    .where(and(eq(financeBills.id, id), eq(financeBills.tenantId, tenantId))).limit(1));
  return rows[0] ?? null;
}

export async function findBillsByIds(ids: string[], tenantId: string): Promise<BillRow[]> {
  if (ids.length === 0) return [];
  return scopedRead((tx) =>
    tx.select().from(financeBills)
      .where(and(inArray(financeBills.id, ids), eq(financeBills.tenantId, tenantId)))
  );
}

/**
 * All bills issued against a vendor, newest first -- backs the
 * finance/vendors/[id] detail page's bill-history rollup (Total Bills/Total
 * Paid/TDS Deducted stat cards + Bill History table). Filters on the
 * existing vendor_id column directly: a FK constraint is only needed to
 * ENFORCE referential integrity, not to filter by it (see migration 0065's
 * note on why that FK is deliberately deferred pending a backfill pass), so
 * this rollup was always buildable with a plain WHERE.
 */
export async function findBillsByVendorAndTenant(vendorId: string, tenantId: string, limit = 500): Promise<BillRow[]> {
  return scopedRead((tx) =>
    tx.select().from(financeBills)
      .where(and(eq(financeBills.vendorId, vendorId), eq(financeBills.tenantId, tenantId)))
      .orderBy(desc(financeBills.createdAt))
      .limit(limit)
  );
}

/**
 * Is `id` an ACTIVE bank account (payments.finance_bank_accounts) of this tenant? finance_payments.bank_account_id
 * is a plain FK, which knows nothing about tenants or status, so the route and the consumer check it here first.
 */
export async function isActiveBankAccount(tenantId: string, id: string): Promise<boolean> {
  const rows = await scopedRead((tx) => tx.select({ id: financeBankAccounts.id }).from(financeBankAccounts)
    .where(and(eq(financeBankAccounts.id, id), eq(financeBankAccounts.tenantId, tenantId), eq(financeBankAccounts.status, "active"))).limit(1));
  return rows.length > 0;
}

export async function isActiveBankAccountTx(tx: Writer, tenantId: string, id: string): Promise<boolean> {
  const rows = await (tx as typeof db).select({ id: financeBankAccounts.id }).from(financeBankAccounts)
    .where(and(eq(financeBankAccounts.id, id), eq(financeBankAccounts.tenantId, tenantId), eq(financeBankAccounts.status, "active"))).limit(1);
  return rows.length > 0;
}

export async function findBillByIdTx(tx: Writer, id: string): Promise<BillRow | null> {
  const rows = await (tx as typeof db).select().from(financeBills).where(eq(financeBills.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function findPaymentById(id: string): Promise<PaymentRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financePayments).where(eq(financePayments.id, id)).limit(1));
  return rows[0] ?? null;
}

/** R15: tenant-scoped payment read — no row from another tenant can be returned. */
export async function findPaymentByIdAndTenant(id: string, tenantId: string): Promise<PaymentRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financePayments)
    .where(and(eq(financePayments.id, id), eq(financePayments.tenantId, tenantId))).limit(1));
  return rows[0] ?? null;
}

export async function findPaymentByIdTx(tx: Writer, id: string): Promise<PaymentRow | null> {
  const rows = await (tx as typeof db).select().from(financePayments).where(eq(financePayments.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * Race-safe status transition for submit-approval: the status predicate is part of
 * the UPDATE itself, so a release that commits after any earlier read can never be
 * overwritten (READ COMMITTED re-evaluates the WHERE on the locked, latest row).
 * Returns the number of rows updated (0 = payment missing, other tenant, or already
 * in a blocked status).
 */
/**
 * Append a row to the payment status history (GAP-FINANCE-PAYMENTS-DETAIL-04). Called from every
 * payment write below, inside the SAME transaction as the status change, so the timeline can
 * never disagree with the payment's current status.
 */
export async function appendPaymentEvent(
  tx: Writer, e: { tenantId: string; paymentId: string; status: string; actorId?: string | null | undefined; note?: string | null | undefined },
): Promise<void> {
  await tx.insert(financePaymentEvents).values({
    tenantId: e.tenantId, paymentId: e.paymentId, status: e.status,
    actorId: e.actorId ?? null, note: e.note ?? null,
  });
}

export async function listPaymentEvents(tenantId: string, paymentId: string) {
  return scopedRead((tx) => tx.select().from(financePaymentEvents)
    .where(and(eq(financePaymentEvents.tenantId, tenantId), eq(financePaymentEvents.paymentId, paymentId)))
    .orderBy(financePaymentEvents.createdAt));
}

export async function updatePaymentUnlessStatusIn(
  tx: Writer, id: string, tenantId: string, blocked: readonly string[], patch: Partial<PaymentInsert>,
): Promise<number> {
  const rows = await tx.update(financePayments)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(financePayments.id, id), eq(financePayments.tenantId, tenantId), notInArray(financePayments.status, [...blocked])))
    .returning({ id: financePayments.id });
  if (rows.length > 0 && typeof patch.status === "string") {
    await appendPaymentEvent(tx, { tenantId, paymentId: id, status: patch.status, actorId: patch.updatedBy });
  }
  return rows.length;
}

export async function updatePayment(tx: Writer, id: string, patch: Partial<PaymentInsert>): Promise<void> {
  const rows = await tx.update(financePayments).set({ ...patch, updatedAt: new Date() }).where(eq(financePayments.id, id))
    .returning({ tenantId: financePayments.tenantId });
  const row = rows[0];
  if (row && typeof patch.status === "string") {
    await appendPaymentEvent(tx, { tenantId: row.tenantId, paymentId: id, status: patch.status, actorId: patch.updatedBy });
  }
}

/**
 * An earlier bill of the SAME vendor carrying the same vendor bill number (case / spacing-insensitive). A rejected bill
 * does not count: the vendor may re-submit the invoice after a rejection. `excludeId` skips the bill itself on a re-drive.
 */
export async function findDuplicateVendorBill(
  tx: Exec, tenantId: string, vendorId: string, key: string, excludeId?: string,
): Promise<{ id: string; billNo: string; status: string } | null> {
  const r = await tx.execute(sql`
    SELECT id::text AS id, bill_no AS "billNo", status
    FROM payments.finance_bills
    WHERE tenant_id = ${tenantId}::uuid AND vendor_id = ${vendorId}::uuid
      AND vendor_bill_no IS NOT NULL
      AND lower(regexp_replace(btrim(vendor_bill_no), '\\s+', ' ', 'g')) = ${key}
      AND status <> 'rejected'
      AND (${excludeId ?? null}::uuid IS NULL OR id <> ${excludeId ?? null}::uuid)
    ORDER BY created_at LIMIT 1`);
  const rows = (Array.isArray(r) ? r : ((r as { rows?: unknown[] } | undefined)?.rows ?? [])) as Array<{ id: string; billNo: string; status: string }>;
  return rows[0] ?? null;
}

/**
 * Where a bill lodged with POST /v1/finance/bills ended up. The route answers 202 before the worker has run, so a bill the
 * worker refuses (e.g. DUPLICATE_VENDOR_BILL_NO from a race the route pre-check could not see) is otherwise invisible:
 * it is created ("created"), refused with the code and reason the worker raised on finance.bill.rejected ("rejected"),
 * or not decided / unknown ("pending").
 */
export async function findBillOutcome(
  tx: Exec, tenantId: string, billId: string,
): Promise<{ state: "created"; billNo: string } | { state: "rejected"; code: string; reason: string } | { state: "pending" }> {
  const rowsOf = (r: unknown) => (Array.isArray(r) ? r : ((r as { rows?: unknown[] } | undefined)?.rows ?? [])) as Array<Record<string, unknown>>;
  const bill = rowsOf(await tx.execute(sql`SELECT bill_no FROM payments.finance_bills WHERE tenant_id = ${tenantId}::uuid AND id = ${billId}::uuid LIMIT 1`))[0];
  if (bill) return { state: "created", billNo: String(bill.bill_no) };
  const rej = rowsOf(await tx.execute(sql`
    SELECT payload->>'code' AS code, payload->>'reason' AS reason FROM _outbox.messages
    WHERE tenant_id = ${tenantId}::uuid AND topic = 'finance.bill.rejected' AND payload->>'billId' = ${billId}
    ORDER BY created_at DESC LIMIT 1`))[0];
  if (rej) {
    const code = String(rej.code ?? "BILL_REFUSED");
    // the worker prefixes its reason with the code ("DUPLICATE_VENDOR_BILL_NO: ..."): show the sentence only
    const raw = String(rej.reason ?? "");
    const prefix = `${code}:`;
    const reason = raw.startsWith(prefix) ? raw.slice(prefix.length).trimStart() : raw;
    return { state: "rejected", code, reason };
  }
  return { state: "pending" };
}

export async function insertBill(tx: Writer, row: BillInsert): Promise<void> {
  await tx.insert(financeBills).values(row);
  if (row.id) await syncBill(tx, row.id, row.tenantId);
}

export async function updateBill(tx: Writer, id: string, patch: Partial<BillInsert>): Promise<void> {
  await tx.update(financeBills).set({ ...patch, updatedAt: new Date() }).where(eq(financeBills.id, id));
  await syncBill(tx, id);
}

/**
 * NEW-001 (FF-06, D-66): the single, race-safe stage advance. The stage, status
 * and version predicates are part of the UPDATE itself, so the database — not a
 * stale pre-read — is the authority (house rule: "the database is the guard").
 *
 * A bill advances `section -> accounts -> pay` by exactly one approval per
 * stage, applied ONLY while the bill is in the stage the approver saw
 * (`fromStage`), has status 'pending' and is at the version the consumer loaded.
 * Zero rows updated means "refuse" — the stage moved, the status changed, or a
 * concurrent approval already won the race — whatever the inbox dedup says.
 *
 * Tenant scope (`tenant_id = $tenantId`) is belt-and-braces on top of FORCE RLS:
 * the consumer runs inside a tenant-scoped transaction, but the explicit
 * predicate makes a cross-tenant advance impossible even if the GUC were unset.
 *
 * Returns the number of rows updated (1 = advanced, 0 = refused).
 */
export async function advanceBillStage(
  tx: Writer,
  args: { id: string; tenantId: string; fromStage: string; toStage: string; toStatus: string; version: number; updatedBy: string },
): Promise<number> {
  // D-F3: record WHO passed WHICH stage (updated_by alone only ever names the last actor). section -> accounts is the
  // section pass; accounts -> pay is the accounts pass that makes the bill 'passed'.
  const now = new Date();
  const stageActor = args.fromStage === "section"
    ? { sectionPassedBy: args.updatedBy, sectionPassedAt: now }
    : args.fromStage === "accounts"
      ? { accountsPassedBy: args.updatedBy, accountsPassedAt: now }
      : {};
  const rows = await tx.update(financeBills)
    .set({ stage: args.toStage, status: args.toStatus, updatedBy: args.updatedBy, version: args.version + 1, updatedAt: now, ...stageActor })
    .where(and(
      eq(financeBills.id, args.id),
      eq(financeBills.tenantId, args.tenantId),
      eq(financeBills.stage, args.fromStage),
      eq(financeBills.status, "pending"),
      eq(financeBills.version, args.version),
    ))
    .returning({ id: financeBills.id });
  if (rows.length > 0) await syncBill(tx, args.id, args.tenantId);
  return rows.length;
}

export async function listPaymentsByTenant(tenantId: string, limit: number, offset: number): Promise<PaymentRow[]> {
  return scopedRead((tx) => tx.select().from(financePayments)
    .where(eq(financePayments.tenantId, tenantId))
    .limit(limit)
    .offset(offset));
}

/**
 * GAP2-FINANCE-PAYMENTS-TOTALS-03: tenant-wide payment counts grouped by raw
 * status, computed in the database — so the register's stat cards reflect ALL
 * payments, not just the first (capped) page. One grouped aggregate, no row
 * transfer. The caller maps raw status -> display bucket.
 */
export async function getPaymentStatusCounts(tenantId: string): Promise<{ total: number; byStatus: Record<string, number> }> {
  const rows = await scopedRead((tx) => tx
    .select({ status: financePayments.status, n: sql<number>`count(*)::int` })
    .from(financePayments)
    .where(eq(financePayments.tenantId, tenantId))
    .groupBy(financePayments.status));
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const r of rows) { byStatus[r.status] = r.n; total += r.n; }
  return { total, byStatus };
}

/**
 * D-F8/D-F12: the LIVE payment row for this bill (anything but failed/cancelled). uq_finance_payments_tenant_bill (partial
 * unique, migration 0195) allows ONE live payment per bill, so the route refuses a second release up front instead of letting
 * the worker hit the index. A failed/cancelled payment (kept for audit) does not count, so the bill can be paid again.
 */
export async function findPaymentForBill(tenantId: string, billId: string): Promise<{ id: string; status: string } | null> {
  const rows = await scopedRead((tx) => tx.select({ id: financePayments.id, status: financePayments.status })
    .from(financePayments)
    .where(and(eq(financePayments.tenantId, tenantId), eq(financePayments.billId, billId), notInArray(financePayments.status, ["failed", "cancelled"])))
    .limit(1));
  return rows[0] ?? null;
}

/**
 * D-F7: the releaser's actionable list -- passed bills the viewer neither lodged nor passed (at the section or accounts
 * stage; a bill passed before migration 0193 has no stage columns, so its last actor updated_by stands in). Filtered in SQL
 * so pagination is exact.
 */
export async function listPassedBillsForReleaser(tenantId: string, viewerId: string, limit: number, offset = 0): Promise<BillRow[]> {
  return scopedRead((tx) => tx.select().from(financeBills)
    .where(and(
      eq(financeBills.tenantId, tenantId),
      // exactly 'passed': the release route and the consumer (assertBillPassed) refuse anything else
      eq(financeBills.status, "passed"),
      ne(financeBills.createdBy, viewerId),
      or(isNull(financeBills.sectionPassedBy), ne(financeBills.sectionPassedBy, viewerId)),
      or(isNull(financeBills.accountsPassedBy), ne(financeBills.accountsPassedBy, viewerId)),
      // legacy passed bill (no stage columns): updated_by is the passer
      or(isNotNull(financeBills.sectionPassedBy), isNotNull(financeBills.accountsPassedBy), ne(financeBills.updatedBy, viewerId)),
    ))
    .orderBy(financeBills.createdAt)
    .limit(limit)
    .offset(offset));
}

export async function listBillsByTenant(tenantId: string, limit: number, offset = 0): Promise<BillRow[]> {
  return scopedRead((tx) => tx.select().from(financeBills)
    .where(eq(financeBills.tenantId, tenantId))
    .limit(limit)
    .offset(offset));
}

/**
 * BUG FIX: returns the inserted row (via RETURNING) so the caller can prime
 * the read cache with the FULL, real row instead of hand-rolling a partial
 * placeholder object — see payments/consumer.ts's paymentInitiate handler and
 * payments/queries.ts's getPayment for the cache-poisoning bug this closes.
 */
export async function insertPayment(tx: Writer, row: PaymentInsert): Promise<PaymentRow> {
  const [inserted] = await tx.insert(financePayments).values(row).returning();
  if (!inserted) throw new Error(`insertPayment: RETURNING produced no row for payment ${row.id}`);
  await appendPaymentEvent(tx, { tenantId: inserted.tenantId, paymentId: inserted.id, status: inserted.status, actorId: inserted.createdBy });
  return inserted;
}

// ── Sample data ("try it") — clearly-marked example bills, safe to clear ──────

// UAT g3 #16: stages must satisfy finance_bills_stage_check ('section','accounts','pay');
// the old 'audit'/'paid' names violated it and made POST /bills/sample-data 500.
const SAMPLE_BILLS: Array<{ billNo: string; grossMinor: bigint; status: string; stage: string }> = [
  { billNo: "[SAMPLE] BILL-001", grossMinor: 1500000n, status: "pending", stage: "section" },
  { billNo: "[SAMPLE] BILL-002", grossMinor: 4200000n, status: "under_review", stage: "accounts" },
  { billNo: "[SAMPLE] BILL-003", grossMinor: 980000n, status: "paid", stage: "pay" },
];

export async function countSampleBills(tenantId: string): Promise<number> {
  const rows = await scopedRead((tx) => tx.select({ id: financeBills.id }).from(financeBills)
    .where(and(eq(financeBills.tenantId, tenantId), eq(financeBills.isSample, true))));
  return rows.length;
}

/** The tenant has no budget head to hang example bills on (finance_bills.head_id is a real FK). */
export class NoBudgetHeadError extends Error {
  readonly code = "NO_BUDGET_HEAD";
  constructor() {
    super("create at least one budget head before adding sample bills");
    this.name = "NoBudgetHeadError";
  }
}

/** Add example bills for a tenant (idempotent). Returns number added. */
export async function seedSampleBills(tenantId: string, actorId: string): Promise<number> {
  if ((await countSampleBills(tenantId)) > 0) return 0;
  // UAT g3 #16: head_id has a FK to budget.finance_heads (fk_fbills_head); a random UUID made the
  // insert fail with a 500. Hang the examples on one of the tenant's own existing heads.
  const [head] = await scopedRead((tx) => tx.select({ id: financeHeads.id }).from(financeHeads)
    .where(eq(financeHeads.tenantId, tenantId)).limit(1));
  if (!head) throw new NoBudgetHeadError();
  const now = new Date();
  const rows: BillInsert[] = SAMPLE_BILLS.map((b) => ({
    id: randomUUID(),
    tenantId,
    billNo: b.billNo,
    vendorId: randomUUID(),
    headId: head.id,
    grossMinor: b.grossMinor,
    netMinor: b.grossMinor,
    stage: b.stage,
    status: b.status,
    isSample: true,
    createdAt: now,
    updatedAt: now,
    createdBy: actorId,
    updatedBy: actorId,
    version: 1,
  }));
  await db.transaction(async (tx) => {
    await tx.insert(financeBills).values(rows);
  });
  return rows.length;
}

/** Remove ONLY this tenant's sample bills. Real bills are never touched. */
export async function clearSampleBills(tenantId: string): Promise<number> {
  return db.transaction(async (tx) => {
    const removed = await tx.delete(financeBills)
      .where(and(eq(financeBills.tenantId, tenantId), eq(financeBills.isSample, true)))
      .returning({ id: financeBills.id });
    return removed.length;
  });
}

export async function listAdvancesByTenant(tenantId: string, limit: number, offset = 0): Promise<AdvanceRow[]> {
  return scopedRead((tx) => tx.select().from(financeAdvances)
    .where(eq(financeAdvances.tenantId, tenantId))
    .limit(limit)
    .offset(offset));
}

/** GAP-FINANCE-EXPENDITURE-ADVANCES-NEW-02: existing advance with this number for the tenant, if any. */
export async function findAdvanceByNo(tenantId: string, advanceNo: string): Promise<{ id: string } | null> {
  const rows = await scopedRead((tx) => tx.select({ id: financeAdvances.id }).from(financeAdvances)
    .where(and(eq(financeAdvances.tenantId, tenantId), eq(financeAdvances.advanceNo, advanceNo)))
    .limit(1));
  return rows[0] ?? null;
}

/** UAT W8-D (P1): tenant-scoped existence read (scopedRead, RLS-safe) for the adjust command. */
export async function findAdvanceInTenant(id: string, tenantId: string): Promise<{ id: string } | null> {
  const rows = await scopedRead((tx) => tx.select({ id: financeAdvances.id }).from(financeAdvances)
    .where(and(eq(financeAdvances.id, id), eq(financeAdvances.tenantId, tenantId)))
    .limit(1));
  return rows[0] ?? null;
}

export async function insertAdvance(tx: Writer, row: AdvanceInsert): Promise<void> {
  await tx.insert(financeAdvances).values(row);
}

export async function findAdvanceByIdTx(tx: Writer, id: string): Promise<AdvanceRow | null> {
  const rows = await (tx as typeof db).select().from(financeAdvances).where(eq(financeAdvances.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * BUG FIX: this used to cast the raw driver rows straight to `AdvanceRow[]`
 * (camelCase) with no actual mapping. `SELECT *` returns the real Postgres
 * column names -- snake_case (tenant_id, adjusted_minor, amount_minor, ...)
 * -- so every field a caller read off the result (advance.tenantId,
 * .adjustedMinor, .amountMinor) was silently `undefined` at runtime despite
 * the type-checker being satisfied by the `as` cast. In consumer.ts's
 * advanceAdjust handler this made `advance.tenantId !== p.tenantId` always
 * true, so every adjustment was rejected as ADVANCE_NOT_FOUND even once the
 * advance genuinely existed for the right tenant.
 * Mirrors the already-correct findDepositByIdForUpdateTx pattern in
 * treasury/repo.ts: map snake_case raw columns onto the drizzle AdvanceRow
 * shape by hand, and BigInt() the two money columns (postgres.js returns
 * bigint/int8 columns as strings from a raw, unmapped query).
 */
export async function findAdvanceByIdForUpdateTx(tx: Exec, id: string): Promise<AdvanceRow | null> {
  const res = await tx.execute(
    sql`SELECT * FROM payments.finance_advances WHERE id = ${id}::uuid FOR UPDATE`
  );
  const rows = (res as { rows?: unknown[] }).rows ?? (res as unknown[]);
  const arr = rows as Array<Record<string, unknown>>;
  if (!arr[0]) return null;
  const r = arr[0];
  return {
    id: r.id, tenantId: r.tenant_id, advanceNo: r.advance_no,
    beneficiary: r.beneficiary, type: r.type,
    amountMinor: BigInt(r.amount_minor as string), currency: r.currency,
    disbursedDate: r.disbursed_date, dueDate: r.due_date,
    adjustedMinor: BigInt((r.adjusted_minor as string) ?? "0"),
    purpose: r.purpose, status: r.status,
    createdAt: r.created_at, updatedAt: r.updated_at,
    createdBy: r.created_by, updatedBy: r.updated_by, version: r.version,
  } as unknown as AdvanceRow;
}

export async function updateAdvance(tx: Writer, id: string, patch: Partial<AdvanceInsert>): Promise<void> {
  await tx.update(financeAdvances).set({ ...patch, updatedAt: new Date() }).where(eq(financeAdvances.id, id));
}

export async function listUCsByTenant(tenantId: string, limit: number): Promise<UCRow[]> {
  return scopedRead((tx) => tx.select().from(financeUC)
    .where(eq(financeUC.tenantId, tenantId))
    .limit(limit));
}

export async function insertUC(tx: Writer, row: UCInsert): Promise<void> {
  await tx.insert(financeUC).values(row);
}

export async function findUCByIdTx(tx: Writer, id: string): Promise<UCRow | null> {
  const rows = await (tx as typeof db).select().from(financeUC).where(eq(financeUC.id, id)).limit(1);
  return rows[0] ?? null;
}
