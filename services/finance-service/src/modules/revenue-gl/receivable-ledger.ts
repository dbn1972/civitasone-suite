/**
 * DEF-25: the accrued-receivable marker. gl.finance_ar_ledger (the AR sub-ledger, existing table) holds one row per
 * municipal demand that finance actually ACCRUED (Dr 1300 / Cr income), so a later receipt, write-off or waiver clears
 * the receivable only for what was accrued. A demand raised before this deployed, or while the tenant was on the cash
 * basis, has no row: its receipt keeps crediting income (revenue recognised on receipt) and its write-off / waiver books
 * nothing -- never a dangling negative 1300 balance.
 *
 * All functions run inside the caller's tenant-scoped transaction and are race-safe (row locks).
 */
import { sql } from "drizzle-orm";

type ExecTx = { execute: (q: unknown) => Promise<unknown> };
type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (Array.isArray(r) ? (r as Row[]) : ((r as { rows?: Row[] } | undefined)?.rows ?? []));

/** Record an accrued demand (idempotent on the demand id). */
export async function openAccruedDemandTx(
  tx: ExecTx, tenantId: string, d: { demandId: string; assesseeId: string; amount: bigint; date: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO gl.finance_ar_ledger (tenant_id, debtor_id, debtor_name, demand_id, invoice_date, amount_minor, received_minor, balance_minor, aging_bucket, status)
    SELECT ${tenantId}::uuid, ${d.assesseeId}::uuid, 'Municipal demand', ${d.demandId}::uuid, ${d.date}::date, ${d.amount}::bigint, 0, ${d.amount}::bigint, '0-30', 'open'
    WHERE NOT EXISTS (SELECT 1 FROM gl.finance_ar_ledger WHERE tenant_id = ${tenantId}::uuid AND demand_id = ${d.demandId}::uuid)`);
}

/**
 * Clear up to `amount` of accrued receivable: for one demand (`demandId`), else oldest-first across the assessee's open
 * accrued demands (BBPS and assessee-level write-offs pay across all demands). Returns the amount actually cleared,
 * which is 0 when nothing was accrued -- the caller treats the remainder as not-from-the-receivable.
 */
export async function clearAccruedTx(
  tx: ExecTx, tenantId: string, c: { amount: bigint; demandId?: string | undefined; assesseeId?: string | undefined },
): Promise<bigint> {
  if (c.amount <= 0n) return 0n;
  let open: Row[] = [];
  if (c.demandId) {
    open = rowsOf(await tx.execute(sql`
      SELECT id, balance_minor FROM gl.finance_ar_ledger
      WHERE tenant_id = ${tenantId}::uuid AND demand_id = ${c.demandId}::uuid AND balance_minor > 0 FOR UPDATE`));
  }
  if (open.length === 0 && c.assesseeId && !c.demandId) {
    open = rowsOf(await tx.execute(sql`
      SELECT id, balance_minor FROM gl.finance_ar_ledger
      WHERE tenant_id = ${tenantId}::uuid AND debtor_id = ${c.assesseeId}::uuid AND balance_minor > 0
      ORDER BY invoice_date, created_at, id FOR UPDATE`));
  }
  let left = c.amount;
  for (const r of open) {
    if (left <= 0n) break;
    const bal = BigInt(String(r.balance_minor));
    const take = bal < left ? bal : left;
    await tx.execute(sql`
      UPDATE gl.finance_ar_ledger
         SET received_minor = received_minor + ${take}::bigint, balance_minor = balance_minor - ${take}::bigint,
             status = CASE WHEN balance_minor - ${take}::bigint = 0 THEN 'paid' ELSE 'open' END
       WHERE id = ${String(r.id)}::uuid AND tenant_id = ${tenantId}::uuid`);
    left -= take;
  }
  return c.amount - left;
}

/** An inter-demand adjustment moves accrued balance between two accrued demands (GL-neutral). Returns the amount moved. */
export async function moveAccruedTx(
  tx: ExecTx, tenantId: string, m: { fromDemandId: string; toDemandId: string; amount: bigint },
): Promise<bigint> {
  const from = rowsOf(await tx.execute(sql`SELECT id, balance_minor FROM gl.finance_ar_ledger WHERE tenant_id = ${tenantId}::uuid AND demand_id = ${m.fromDemandId}::uuid FOR UPDATE`))[0];
  const to = rowsOf(await tx.execute(sql`SELECT id FROM gl.finance_ar_ledger WHERE tenant_id = ${tenantId}::uuid AND demand_id = ${m.toDemandId}::uuid FOR UPDATE`))[0];
  if (!from || !to) return 0n; // both demands must be accrued, else there is nothing to carry across
  const bal = BigInt(String(from.balance_minor));
  const take = bal < m.amount ? bal : m.amount;
  if (take <= 0n) return 0n;
  await tx.execute(sql`UPDATE gl.finance_ar_ledger SET balance_minor = balance_minor - ${take}::bigint, amount_minor = amount_minor - ${take}::bigint,
    status = CASE WHEN balance_minor - ${take}::bigint = 0 THEN 'paid' ELSE status END WHERE id = ${String(from.id)}::uuid AND tenant_id = ${tenantId}::uuid`);
  await tx.execute(sql`UPDATE gl.finance_ar_ledger SET balance_minor = balance_minor + ${take}::bigint, amount_minor = amount_minor + ${take}::bigint,
    status = 'open' WHERE id = ${String(to.id)}::uuid AND tenant_id = ${tenantId}::uuid`);
  return take;
}
