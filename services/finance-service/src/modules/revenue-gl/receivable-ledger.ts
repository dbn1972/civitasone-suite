/**
 * DEF-25: the accrued-receivable marker. gl.finance_ar_ledger (the AR sub-ledger, existing table) holds one row per
 * municipal demand that finance actually ACCRUED (Dr 1300 / Cr income), so a later receipt, write-off or waiver clears
 * the receivable only for what was accrued. A demand raised before this deployed, or while the tenant was on the cash
 * basis, has no row: its write-off / waiver books nothing -- never a dangling negative 1300 balance.
 *
 * Scoping: the table is shared with platform billing (source 'billing_event', debtor_id = tenantId) and opening-balance
 * import ('opening_import'). Everything here reads and writes ONLY source = 'municipal' rows.
 *
 * Ordering: revenue.receipt.captured and revenue.demand.raised travel on separate topics, so a receipt can beat its demand's
 * accrual. A demand-named receipt that finds NO row for its demand is PARKED (gl.finance_ar_applications.parked_minor): the
 * caller books it Dr cash / Cr 1300 (never income), and openAccruedDemandTx nets the parked amount against the demand the
 * moment it accrues (Dr 1300 / Cr income), so income is recognised exactly once and no open AR is orphaned.
 *
 * Replay: a receipt / write-off / waiver is recorded in gl.finance_ar_applications keyed on its own document id; a replay
 * under a NEW messageId finds the row and returns the original outcome instead of clearing the sub-ledger a second time.
 *
 * All functions run inside the caller's tenant-scoped transaction and are race-safe (row locks + a per-demand advisory lock).
 */
import { sql } from "drizzle-orm";

type ExecTx = { execute: (q: unknown) => Promise<unknown> };
type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (Array.isArray(r) ? (r as Row[]) : ((r as { rows?: Row[] } | undefined)?.rows ?? []));

/** The gl.finance_ar_ledger.source tag of a municipal demand accrual (allowed by finance_ar_ledger_source_check, 0198). */
export const MUNICIPAL_SOURCE = "municipal";

export type ArDocType = "receipt" | "write_off" | "waiver";

/** Serialises "accrue this demand" against "a receipt for this demand arrives", so neither can miss the other. */
async function lockDemandTx(tx: ExecTx, tenantId: string, demandId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`ar-municipal:${tenantId}:${demandId}`}))`);
}

/**
 * Record an accrued demand (idempotent on the demand id). Receipts that arrived before this accrual (parked) are netted
 * against it straight away. Returns the parked amount settled (0 when none).
 */
export async function openAccruedDemandTx(
  tx: ExecTx, tenantId: string, d: { demandId: string; assesseeId: string; amount: bigint; date: string },
): Promise<bigint> {
  await lockDemandTx(tx, tenantId, d.demandId);
  const inserted = rowsOf(await tx.execute(sql`
    INSERT INTO gl.finance_ar_ledger (tenant_id, debtor_id, debtor_name, demand_id, invoice_date, amount_minor, received_minor, balance_minor, aging_bucket, status, source)
    SELECT ${tenantId}::uuid, ${d.assesseeId}::uuid, 'Municipal demand', ${d.demandId}::uuid, ${d.date}::date, ${d.amount}::bigint, 0, ${d.amount}::bigint, '0-30', 'open', ${MUNICIPAL_SOURCE}
    WHERE NOT EXISTS (SELECT 1 FROM gl.finance_ar_ledger WHERE tenant_id = ${tenantId}::uuid AND demand_id = ${d.demandId}::uuid)
    RETURNING id`));
  const row = inserted[0];
  if (!row) return 0n;
  const pending = rowsOf(await tx.execute(sql`
    SELECT doc_type, doc_id, parked_minor - parked_settled_minor AS rem FROM gl.finance_ar_applications
    WHERE tenant_id = ${tenantId}::uuid AND demand_id = ${d.demandId}::uuid AND doc_type = 'receipt' AND parked_minor > parked_settled_minor
    ORDER BY created_at, doc_id FOR UPDATE`));
  let left = d.amount;
  for (const p of pending) {
    if (left <= 0n) break;
    const rem = BigInt(String(p.rem));
    const take = rem < left ? rem : left;
    await tx.execute(sql`
      UPDATE gl.finance_ar_applications SET parked_settled_minor = parked_settled_minor + ${take}::bigint
      WHERE tenant_id = ${tenantId}::uuid AND doc_type = ${String(p.doc_type)} AND doc_id = ${String(p.doc_id)}`);
    left -= take;
  }
  const settled = d.amount - left;
  if (settled > 0n) {
    await tx.execute(sql`
      UPDATE gl.finance_ar_ledger
         SET received_minor = received_minor + ${settled}::bigint, balance_minor = balance_minor - ${settled}::bigint,
             status = CASE WHEN balance_minor - ${settled}::bigint = 0 THEN 'paid' ELSE 'open' END
       WHERE id = ${String(row.id)}::uuid AND tenant_id = ${tenantId}::uuid`);
  }
  return settled;
}

/** Claim a source document. Returns its stored outcome when it was already applied (a replay), else null. */
async function claimDocTx(
  tx: ExecTx, tenantId: string, doc: { type: ArDocType; id: string }, c: { amount: bigint; demandId?: string | undefined; assesseeId?: string | undefined },
): Promise<{ cleared: bigint; parked: bigint } | null> {
  const claimed = rowsOf(await tx.execute(sql`
    INSERT INTO gl.finance_ar_applications (tenant_id, doc_type, doc_id, demand_id, assessee_id, amount_minor)
    VALUES (${tenantId}::uuid, ${doc.type}, ${doc.id}, ${c.demandId ?? null}::uuid, ${c.assesseeId ?? null}::uuid, ${c.amount}::bigint)
    ON CONFLICT (tenant_id, doc_type, doc_id) DO NOTHING RETURNING doc_id`));
  if (claimed.length > 0) return null;
  const prior = rowsOf(await tx.execute(sql`
    SELECT cleared_minor, parked_minor FROM gl.finance_ar_applications
    WHERE tenant_id = ${tenantId}::uuid AND doc_type = ${doc.type} AND doc_id = ${doc.id}`))[0];
  return { cleared: BigInt(String(prior?.cleared_minor ?? 0)), parked: BigInt(String(prior?.parked_minor ?? 0)) };
}

async function recordDocTx(tx: ExecTx, tenantId: string, doc: { type: ArDocType; id: string }, cleared: bigint, parked: bigint): Promise<void> {
  await tx.execute(sql`
    UPDATE gl.finance_ar_applications SET cleared_minor = ${cleared}::bigint, parked_minor = ${parked}::bigint
    WHERE tenant_id = ${tenantId}::uuid AND doc_type = ${doc.type} AND doc_id = ${doc.id}`);
}

async function clearRowsTx(
  tx: ExecTx, tenantId: string, c: { amount: bigint; demandId?: string | undefined; assesseeId?: string | undefined },
): Promise<bigint> {
  let open: Row[] = [];
  if (c.demandId) {
    open = rowsOf(await tx.execute(sql`
      SELECT id, balance_minor FROM gl.finance_ar_ledger
      WHERE tenant_id = ${tenantId}::uuid AND source = ${MUNICIPAL_SOURCE} AND demand_id = ${c.demandId}::uuid AND balance_minor > 0 FOR UPDATE`));
  }
  if (open.length === 0 && c.assesseeId && !c.demandId) {
    open = rowsOf(await tx.execute(sql`
      SELECT id, balance_minor FROM gl.finance_ar_ledger
      WHERE tenant_id = ${tenantId}::uuid AND source = ${MUNICIPAL_SOURCE} AND debtor_id = ${c.assesseeId}::uuid AND balance_minor > 0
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

/**
 * Clear up to `amount` of accrued MUNICIPAL receivable: for one demand (`demandId`), else oldest-first across the assessee's
 * open municipal demands (BBPS and assessee-level write-offs pay across all demands). Returns the amount actually cleared,
 * which is 0 when nothing was accrued -- the caller treats the remainder as not-from-the-receivable.
 * With `doc` the clearing is keyed on the source document: a replay returns the original amount and clears nothing again.
 */
export async function clearAccruedTx(
  tx: ExecTx, tenantId: string, c: { amount: bigint; demandId?: string | undefined; assesseeId?: string | undefined; doc?: { type: ArDocType; id: string } | undefined },
): Promise<bigint> {
  if (c.amount <= 0n) return 0n;
  if (c.doc) {
    const prior = await claimDocTx(tx, tenantId, c.doc, c);
    if (prior) return prior.cleared;
  }
  const cleared = await clearRowsTx(tx, tenantId, c);
  if (c.doc) await recordDocTx(tx, tenantId, c.doc, cleared, 0n);
  return cleared;
}

/**
 * A revenue receipt against the accrued receivable. Returns `cleared` (settled accrued rows) and `parked` (the whole
 * receipt when it names a demand finance has NO ledger row for yet -- the accrual is still in flight, so the receipt must
 * credit 1300, not income; openAccruedDemandTx nets it on arrival). A receipt for a demand that has a row, or one naming
 * only the assessee, behaves exactly as before: the un-accrued remainder is revenue on receipt. Idempotent on `receiptId`.
 */
export async function applyReceiptTx(
  tx: ExecTx, tenantId: string, r: { receiptId: string; amount: bigint; demandId?: string | undefined; assesseeId?: string | undefined },
): Promise<{ cleared: bigint; parked: bigint }> {
  if (r.amount <= 0n) return { cleared: 0n, parked: 0n };
  if (r.demandId) await lockDemandTx(tx, tenantId, r.demandId);
  const doc = { type: "receipt" as const, id: r.receiptId };
  const prior = await claimDocTx(tx, tenantId, doc, r);
  if (prior) return prior;
  const cleared = await clearRowsTx(tx, tenantId, r);
  let parked = 0n;
  if (cleared === 0n && r.demandId) {
    // No row of ANY source for this demand: the accrual has not landed (a paid-off or opening-import row means it is not in flight).
    const exists = rowsOf(await tx.execute(sql`
      SELECT 1 FROM gl.finance_ar_ledger WHERE tenant_id = ${tenantId}::uuid AND demand_id = ${r.demandId}::uuid LIMIT 1`));
    if (exists.length === 0) parked = r.amount;
  }
  await recordDocTx(tx, tenantId, doc, cleared, parked);
  return { cleared, parked };
}

/** An inter-demand adjustment moves accrued balance between two accrued demands (GL-neutral). Returns the amount moved. */
export async function moveAccruedTx(
  tx: ExecTx, tenantId: string, m: { fromDemandId: string; toDemandId: string; amount: bigint },
): Promise<bigint> {
  const from = rowsOf(await tx.execute(sql`SELECT id, balance_minor FROM gl.finance_ar_ledger WHERE tenant_id = ${tenantId}::uuid AND source = ${MUNICIPAL_SOURCE} AND demand_id = ${m.fromDemandId}::uuid FOR UPDATE`))[0];
  const to = rowsOf(await tx.execute(sql`SELECT id FROM gl.finance_ar_ledger WHERE tenant_id = ${tenantId}::uuid AND source = ${MUNICIPAL_SOURCE} AND demand_id = ${m.toDemandId}::uuid FOR UPDATE`))[0];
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
