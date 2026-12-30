import { eq, and, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { outstandingSanctionsTx } from "./sanction-outstanding.js";
import {
  financeBudgetAllocation, financeReappropriationLog,
  type BudgetAllocationRow, type BudgetAllocationInsert,
} from "./allocation-schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function findAllocation(tenantId: string, headId: string, fy: string): Promise<BudgetAllocationRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeBudgetAllocation)
    .where(and(
      eq(financeBudgetAllocation.tenantId, tenantId),
      eq(financeBudgetAllocation.headId, headId),
      eq(financeBudgetAllocation.fy, fy),
    )).limit(1));
  return rows[0] ?? null;
}

export async function findAllocationTx(tx: Writer, tenantId: string, headId: string, fy: string): Promise<BudgetAllocationRow | null> {
  const rows = await (tx as typeof db).select().from(financeBudgetAllocation)
    .where(and(
      eq(financeBudgetAllocation.tenantId, tenantId),
      eq(financeBudgetAllocation.headId, headId),
      eq(financeBudgetAllocation.fy, fy),
    )).limit(1);
  return rows[0] ?? null;
}

/**
 * Synchronous route pre-check for POST /v1/finance/budget-allocations (#2464 review should-fix 2): when the request
 * would cut an existing allocation below committed + expended + approved sanctions, the floor in paise; else null.
 * The consumer keeps the same guard as the race-safe backstop.
 */
export async function allocationCutFloor(
  tenantId: string, headId: string, fy: string, requestedMinor: bigint,
): Promise<{ floor: bigint; committed: bigint; expended: bigint; sanctioned: bigint } | null> {
  return scopedRead(async (tx) => {
    const existing = await findAllocationTx(tx, tenantId, headId, fy);
    if (!existing || requestedMinor >= existing.allocatedMinor) return null;
    const sanctioned = await outstandingSanctionsTx(tx, tenantId, headId, fy);
    const floor = existing.committedMinor + existing.actualMinor + sanctioned;
    return requestedMinor < floor
      ? { floor, committed: existing.committedMinor, expended: existing.actualMinor, sanctioned }
      : null;
  });
}

export async function upsertAllocation(tx: Writer, row: BudgetAllocationInsert): Promise<void> {
  const existing = await findAllocationTx(tx, row.tenantId, row.headId, row.fy);
  if (existing) {
    const patch: Partial<BudgetAllocationInsert> = {
      updatedBy: row.updatedBy,
      updatedAt: new Date(),
      version: (existing.version ?? 1) + 1,
    };
    if (row.allocatedMinor !== undefined) patch.allocatedMinor = row.allocatedMinor;
    await tx.update(financeBudgetAllocation).set(patch).where(eq(financeBudgetAllocation.id, existing.id));
  } else {
    await tx.insert(financeBudgetAllocation).values(row);
  }
}

export async function addCommitted(tx: Writer, id: string, deltaMinor: bigint): Promise<void> {
  await tx.update(financeBudgetAllocation)
    .set({ committedMinor: sql`${financeBudgetAllocation.committedMinor} + ${deltaMinor}`, updatedAt: new Date() })
    .where(eq(financeBudgetAllocation.id, id));
}

export async function moveAllocation(tx: Writer, fromId: string, toId: string, amountMinor: bigint): Promise<void> {
  await tx.update(financeBudgetAllocation)
    .set({ allocatedMinor: sql`${financeBudgetAllocation.allocatedMinor} - ${amountMinor}`, updatedAt: new Date() })
    .where(eq(financeBudgetAllocation.id, fromId));
  await tx.update(financeBudgetAllocation)
    .set({ allocatedMinor: sql`${financeBudgetAllocation.allocatedMinor} + ${amountMinor}`, updatedAt: new Date() })
    .where(eq(financeBudgetAllocation.id, toId));
}

export async function logReappropriation(tx: Writer, row: typeof financeReappropriationLog.$inferInsert): Promise<void> {
  await tx.insert(financeReappropriationLog).values(row);
}

export async function listAllocations(tenantId: string, fy: string | undefined, limit: number) {
  const conditions = [eq(financeBudgetAllocation.tenantId, tenantId)];
  if (fy) conditions.push(eq(financeBudgetAllocation.fy, fy));
  return scopedRead((tx) => tx.select().from(financeBudgetAllocation).where(and(...conditions)).limit(limit));
}

/** Executor that can run raw SQL (drizzle db or tx). */
type Exec = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * Atomic, race-safe commitment registration. Increments committed_minor only
 * if there is still enough headroom. Returns true when a row was updated,
 * false when the guard rejected it (caller must reject the bill).
 *
 * BUG FIX (misleading dead `enforce` flag): this guard used to also accept
 * `enforce = false` as a bypass, but the unconditional DB CHECK
 * chk_allocation_no_overcommit (migrations/0056_allocation_no_overcommit.sql)
 * made that bypass unreachable in practice — the UPDATE would still be
 * rejected, just by a raw Postgres constraint-violation exception instead of
 * this function's normal "0 rows" return path, so callers got an untriaged
 * PostgresError instead of the clean OVER_APPROPRIATION domain error. The
 * `enforce` column is gone (migrations/0067_drop_allocation_enforce.sql); this
 * guard is now the sole, always-on gate, so the clean domain error is what
 * actually fires and the DB constraint is pure defense-in-depth.
 */
export async function addCommittedGuarded(tx: Exec, id: string, deltaMinor: bigint): Promise<boolean> {
  const rows = await tx.execute(sql`
    UPDATE budget.finance_budget_allocation
       SET committed_minor = committed_minor + ${deltaMinor}, updated_at = now()
     WHERE id = ${id}
       AND allocated_minor - committed_minor - actual_minor >= ${deltaMinor}
    RETURNING id
  `);
  return (rows as unknown as unknown[]).length > 0;
}

/**
 * Release a commitment (bill rejected before it was passed): committed_minor -= delta, floored at 0 so a
 * redelivery or an already-drained row can never drive it negative. Single atomic UPDATE.
 */
export async function releaseCommittedGuarded(tx: Exec, id: string, deltaMinor: bigint): Promise<boolean> {
  const rows = await tx.execute(sql`
    UPDATE budget.finance_budget_allocation
       SET committed_minor = GREATEST(committed_minor - ${deltaMinor}, 0), updated_at = now()
     WHERE id = ${id}
    RETURNING id
  `);
  return (rows as unknown as unknown[]).length > 0;
}

/**
 * M2: settle a committed appropriation into actual on payment release. Moves
 * `amountMinor` from committed_minor to actual_minor in a single atomic guarded
 * UPDATE — same locking discipline as addCommittedGuarded. The guard
 * (committed_minor >= amount) makes the move idempotent under redelivery: once
 * the commitment has been drained, a redelivered payment finds committed_minor
 * below the amount and the rowcount is 0 (no double-move). available =
 * allocated - (committed + actual) is invariant across the move. Returns true
 * when the move was applied, false when the guard rejected it.
 */
export async function settleCommittedToActualGuarded(tx: Exec, id: string, amountMinor: bigint): Promise<boolean> {
  const rows = await tx.execute(sql`
    UPDATE budget.finance_budget_allocation
       SET committed_minor = committed_minor - ${amountMinor},
           actual_minor    = actual_minor + ${amountMinor},
           updated_at = now()
     WHERE id = ${id}
       AND committed_minor >= ${amountMinor}
    RETURNING id
  `);
  return (rows as unknown as unknown[]).length > 0;
}

/**
 * Atomic re-appropriation move guarded against driving the source allocation
 * below its already-committed+actual usage. Decrements source and increments
 * target in a single statement pair under the surrounding tx. Returns false if
 * the source guard rejected the move.
 */
export async function moveAllocationGuarded(tx: Exec, fromId: string, toId: string, amountMinor: bigint): Promise<boolean> {
  // #2464 review (TE-02): the approved sanctions still outstanding on the source head are committed too -- sanctioned
  // money cannot be re-appropriated away. The source row is locked first (the sanction approval locks the same row).
  const src = (await tx.execute(sql`
    SELECT tenant_id::text AS tenant_id, head_id::text AS head_id, fy FROM budget.finance_budget_allocation WHERE id = ${fromId} FOR UPDATE
  `)) as unknown as Array<{ tenant_id: string; head_id: string; fy: string }>;
  if (!src[0]) return false;
  const sanctioned = await outstandingSanctionsTx(tx, src[0].tenant_id, src[0].head_id, src[0].fy);
  const dec = await tx.execute(sql`
    UPDATE budget.finance_budget_allocation
       SET allocated_minor = allocated_minor - ${amountMinor}, updated_at = now()
     WHERE id = ${fromId}
       AND allocated_minor - committed_minor - actual_minor - ${sanctioned} >= ${amountMinor}
    RETURNING id
  `);
  if ((dec as unknown as unknown[]).length === 0) return false;
  await tx.execute(sql`
    UPDATE budget.finance_budget_allocation
       SET allocated_minor = allocated_minor + ${amountMinor}, updated_at = now()
     WHERE id = ${toId}
  `);
  return true;
}

/**
 * UAT D-F1: the budget allocation (finance_budget_allocation) is what a user sets; the journal / payment / bill-posting
 * provision control (budget/provision.ts, gl/consumer.ts) reads the BE/RE row in budget.finance_budgets. Without this a
 * head with an allocation but no hand-seeded BE row was refused NO_BUDGET_PROVISION. Called in the same transaction as
 * every allocation write so the two never diverge for an allocation-driven head:
 *  - no BE/RE row for (head, FY): create one, BE = RE = the allocation, utilised 0 (idempotent: ON CONFLICT DO NOTHING);
 *  - a row exists and is still "pristine" (BE = RE = the PREVIOUS allocation, i.e. never revised by a supplementary grant
 *    or an RE re-appropriation): move BE and RE with the allocation, never below what is already utilised;
 *  - a row that was revised, or hand-seeded with different figures, is left alone: BE/RE stays the formal GFR instrument.
 * `previousMinor` is the allocation before this write (null when the allocation is new).
 */
export async function syncBudgetProvisionTx(
  tx: Writer, p: { tenantId: string; headId: string; fy: string; previousMinor: bigint | null; newMinor: bigint; actorId: string },
): Promise<void> {
  const ex = tx as unknown as Exec;
  // a zero allocation draws nothing: do not create an existence-only row for it
  if (p.newMinor > 0n) await ex.execute(sql`
    INSERT INTO budget.finance_budgets (tenant_id, head_id, fy, be_minor, re_minor, created_by, updated_by)
    VALUES (${p.tenantId}::uuid, ${p.headId}::uuid, ${p.fy}, ${p.newMinor}, ${p.newMinor}, ${p.actorId}::uuid, ${p.actorId}::uuid)
    ON CONFLICT (tenant_id, head_id, fy) DO NOTHING
  `);
  if (p.previousMinor === null || p.previousMinor === p.newMinor) return;
  await ex.execute(sql`
    UPDATE budget.finance_budgets
       SET be_minor = GREATEST(${p.newMinor}, utilised_minor), re_minor = GREATEST(${p.newMinor}, utilised_minor),
           updated_by = ${p.actorId}::uuid, updated_at = now(), version = version + 1
     WHERE tenant_id = ${p.tenantId}::uuid AND head_id = ${p.headId}::uuid AND fy = ${p.fy}
       AND be_minor = ${p.previousMinor} AND re_minor = ${p.previousMinor}
  `);
}
