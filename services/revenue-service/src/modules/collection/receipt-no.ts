import { sql } from "drizzle-orm";
import { financialYearOf, generateReceiptNo } from "./domain.js";

/** Minimal handle: the caller's open transaction. */
export interface ExecTx {
  execute: (q: ReturnType<typeof sql>) => Promise<unknown>;
}

/**
 * MUN-09: allocate the next receipt number RCT-{FY}-{SEQ:8}, per tenant per
 * financial year, inside the caller's transaction. A transaction-scoped
 * advisory lock serialises allocators for the same (tenant, FY); the unique
 * index uq_receipts_tenant_receipt_no (migration 0027) is the backstop.
 */
export async function nextReceiptNoTx(tx: ExecTx, tenantId: string, now: Date = new Date()): Promise<string> {
  const fy = financialYearOf(now);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`receipt_no:${tenantId}:${fy}`}, 0))`);
  const pattern = `^RCT-${fy}-[0-9]{8}$`;
  const res = (await tx.execute(
    sql`SELECT COALESCE(MAX(right(receipt_no, 8)::int), 0) AS last FROM collection.receipts WHERE tenant_id = ${tenantId} AND receipt_no ~ ${pattern}`,
  )) as unknown;
  const rows = (Array.isArray(res) ? res : (res as { rows?: unknown[] }).rows ?? []) as Array<{ last?: number | string }>;
  const last = Number(rows[0]?.last ?? 0);
  return generateReceiptNo(fy, last + 1);
}
