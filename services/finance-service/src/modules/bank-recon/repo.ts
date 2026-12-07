import { eq, and, or, isNull, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import {
  bankStatement, bankStatementLines,
  type BankStatementRow, type BankStatementInsert, type BankStatementLineRow,
} from "./schema.js";
import { financePayments } from "../payments/schema.js";
import { financeChallans } from "../treasury/schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function insertStatement(tx: Writer, row: BankStatementInsert): Promise<void> {
  await tx.insert(bankStatement).values(row);
}

export async function insertLine(tx: Writer, row: typeof bankStatementLines.$inferInsert): Promise<void> {
  await tx.insert(bankStatementLines).values(row);
}

export async function findStatement(id: string, tenantId: string): Promise<BankStatementRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(bankStatement)
    .where(and(eq(bankStatement.id, id), eq(bankStatement.tenantId, tenantId))).limit(1));
  return rows[0] ?? null;
}

/**
 * Tx-scoped variant of findStatement: reads through the CALLER's already-open
 * transaction instead of opening a nested one via scopedRead. Use this from
 * inside a db.transaction() callback (e.g. finance.bank_statement.reconcile) —
 * calling the scopedRead-based findStatement there opens a second, nested
 * transaction that needs an extra pool connection while the outer transaction
 * already holds one; under load (pool.max concurrent outer transactions all
 * doing the same nested read) every one of them blocks forever waiting on a
 * connection the others are holding hostage. Keep findStatement itself for its
 * legitimate non-transactional (route-handler) callers.
 */
export async function findStatementTx(tx: Writer, id: string, tenantId: string): Promise<BankStatementRow | null> {
  const rows = await (tx as typeof db).select().from(bankStatement)
    .where(and(eq(bankStatement.id, id), eq(bankStatement.tenantId, tenantId))).limit(1);
  return rows[0] ?? null;
}

export async function linesForStatement(tx: Writer, statementId: string, limit = 500): Promise<BankStatementLineRow[]> {
  return (tx as typeof db).select().from(bankStatementLines)
    .where(eq(bankStatementLines.statementId, statementId))
    .limit(limit);
}

export async function listStatements(tenantId: string, limit: number) {
  return scopedRead((tx) => tx.select().from(bankStatement)
    .where(eq(bankStatement.tenantId, tenantId)).limit(limit));
}

/**
 * Unreconciled payments (money out) for a tenant — match against debit statement
 * lines. H2: when `bankAccountId` is supplied (the statement's own account) the
 * candidate set is scoped so a payment tagged to a DIFFERENT bank account cannot
 * match this statement's lines. Payments with a NULL bank_account_id stay
 * eligible (legacy/untagged), preserving prior behaviour.
 */
export async function unreconciledPayments(tenantId: string, bankAccountId?: string, limit = 500) {
  return scopedRead((tx) => unreconciledPaymentsQuery(tx, tenantId, bankAccountId, limit));
}

/** Tx-scoped variant of unreconciledPayments — see findStatementTx for why. */
export async function unreconciledPaymentsTx(tx: Writer, tenantId: string, bankAccountId?: string, limit = 500) {
  return unreconciledPaymentsQuery(tx as typeof db, tenantId, bankAccountId, limit);
}

function unreconciledPaymentsQuery(tx: typeof db, tenantId: string, bankAccountId: string | undefined, limit: number) {
  return tx.select({
    id: financePayments.id,
    amountMinor: financePayments.amountMinor,
    date: sql<string>`to_char(${financePayments.createdAt}, 'YYYY-MM-DD')`,
    reference: financePayments.utr,
  }).from(financePayments)
    .where(and(
      eq(financePayments.tenantId, tenantId),
      eq(financePayments.reconciled, false),
      ...(bankAccountId
        ? [or(isNull(financePayments.bankAccountId), eq(financePayments.bankAccountId, bankAccountId))!]
        : []),
    ))
    .limit(limit);
}

/**
 * Unreconciled challans/receipts (money in) — match against credit statement
 * lines. H2: scoped to the statement's bank account when supplied; untagged
 * (NULL) challans remain eligible.
 */
export async function unreconciledChallans(tenantId: string, bankAccountId?: string, limit = 500) {
  return scopedRead((tx) => unreconciledChallansQuery(tx, tenantId, bankAccountId, limit));
}

/** Tx-scoped variant of unreconciledChallans — see findStatementTx for why. */
export async function unreconciledChallansTx(tx: Writer, tenantId: string, bankAccountId?: string, limit = 500) {
  return unreconciledChallansQuery(tx as typeof db, tenantId, bankAccountId, limit);
}

function unreconciledChallansQuery(tx: typeof db, tenantId: string, bankAccountId: string | undefined, limit: number) {
  return tx.select({
    id: financeChallans.id,
    amountMinor: financeChallans.amountMinor,
    date: sql<string>`to_char(${financeChallans.createdAt}, 'YYYY-MM-DD')`,
    reference: financeChallans.challanNo,
    backLinked: sql<boolean>`(${financeChallans.sourceService} IS NOT NULL AND ${financeChallans.sourceRef} IS NOT NULL)`,
  }).from(financeChallans)
    .where(and(
      eq(financeChallans.tenantId, tenantId),
      eq(financeChallans.reconciled, false),
      ...(bankAccountId
        ? [or(isNull(financeChallans.bankAccountId), eq(financeChallans.bankAccountId, bankAccountId))!]
        : []),
    ))
    .limit(limit);
}

export async function markLineMatched(tx: Writer, lineId: string, matchType: string, matchId: string): Promise<void> {
  await tx.update(bankStatementLines)
    .set({ matched: true, matchType, matchId, matchedAt: new Date() })
    .where(eq(bankStatementLines.id, lineId));
}

/** Executor that can run raw SQL (drizzle db or tx). */
type Exec = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * H1: reconcile a payment exactly once. Guarded on reconciled=false so two
 * concurrent /reconcile calls cannot both match the same payment to two
 * different statement lines. Returns true if this caller won the match.
 */
export async function markPaymentReconciled(tx: Exec, id: string, lineId: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    UPDATE payments.finance_payments
       SET reconciled = true, reconciled_line_id = ${lineId}, reconciled_at = now()
     WHERE id = ${id} AND reconciled = false
    RETURNING id
  `);
  return (rows as unknown as unknown[]).length > 0;
}

/** H1: reconcile a challan exactly once (guarded on reconciled=false). */
export async function markChallanReconciled(tx: Exec, id: string, lineId: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    UPDATE treasury.finance_challans
       SET reconciled = true, reconciled_line_id = ${lineId}, reconciled_at = now()
     WHERE id = ${id} AND reconciled = false
    RETURNING id
  `);
  return (rows as unknown as unknown[]).length > 0;
}

/**
 * DEF-02: the challan fields a payment-confirmed event needs. Returns null when
 * the challan carries no cross-service back-link (finance-ops-initiated challan),
 * in which case there is no originating record to confirm.
 */
export async function findChallanConfirmationTx(tx: Writer, tenantId: string, id: string) {
  const rows = await tx.select({
    id: financeChallans.id,
    challanNo: financeChallans.challanNo,
    amountMinor: financeChallans.amountMinor,
    currency: financeChallans.currency,
    sourceService: financeChallans.sourceService,
    sourceRef: financeChallans.sourceRef,
  }).from(financeChallans)
    .where(and(eq(financeChallans.id, id), eq(financeChallans.tenantId, tenantId)))
    .limit(1);
  const row = rows[0];
  if (!row || !row.sourceService || !row.sourceRef) return null;
  return { ...row, sourceService: row.sourceService, sourceRef: row.sourceRef };
}

/** All lines for a statement (no tx). */
export async function allLines(statementId: string, limit = 500): Promise<BankStatementLineRow[]> {
  return scopedRead((tx) => tx.select().from(bankStatementLines).where(eq(bankStatementLines.statementId, statementId)).limit(limit));
}
