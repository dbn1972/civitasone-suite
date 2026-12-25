import { sql } from "drizzle-orm";
import type { db } from "../../shared/db.js";

export interface DaRateRow {
  id: string;
  effectiveFrom: string;
  rateBps: number;
  orderRef: string | null;
  createdAt: string;
}

type Tx = Pick<typeof db, "execute">;

/** Every DA row of the tenant, oldest first. Call inside a tenant-scoped transaction (RLS). */
export async function loadDaRates(tx: Tx, tenantId: string): Promise<DaRateRow[]> {
  const rows = (await tx.execute(sql`
    SELECT id, to_char(effective_from, 'YYYY-MM-DD') AS effective_from, rate_bps, order_ref, created_at
      FROM payroll.dearness_allowance_rates
     WHERE tenant_id = ${tenantId}::uuid
     ORDER BY effective_from ASC
  `)) as unknown as Array<{ id: string; effective_from: string; rate_bps: number; order_ref: string | null; created_at: string | Date }>;
  return rows.map((r) => ({
    id: r.id, effectiveFrom: r.effective_from, rateBps: Number(r.rate_bps), orderRef: r.order_ref,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

/**
 * Processed payroll months (YYYY-MM) that resolve their DA from `rate`: months in
 * [rate.effectiveFrom, next rate's effectiveFrom) with a run that is past draft
 * (processing / computed / approved / disbursed / paid; draft, failed and cancelled runs never priced a payslip). Deleting such a rate would silently
 * re-price (or fail) a payroll that has already been run.
 */
export async function processedMonthsUsingRate(tx: Tx, tenantId: string, rate: DaRateRow, all: DaRateRow[]): Promise<string[]> {
  const next = all.find((r) => r.effectiveFrom > rate.effectiveFrom);
  const from = rate.effectiveFrom.slice(0, 7);
  const to = next ? next.effectiveFrom.slice(0, 7) : null;
  const rows = (await tx.execute(sql`
    SELECT DISTINCT month FROM payroll.payroll_runs
     WHERE tenant_id = ${tenantId}::uuid
       AND status IN ('processing', 'computed', 'approved', 'disbursed', 'paid')
       AND month >= ${from}
       AND (${to}::text IS NULL OR month < ${to})
     ORDER BY month
  `)) as unknown as Array<{ month: string }>;
  return rows.map((r) => String(r.month).trim());
}

/**
 * Per-tenant advisory lock keyed on the DA series. The delete consumer takes it exclusively; a
 * payroll run takes it shared while it looks up its DA rate, so a delete cannot interleave with
 * a run's lookup (transaction-scoped: released at commit / rollback).
 */
export async function lockDaRates(tx: Tx, tenantId: string, mode: "shared" | "exclusive"): Promise<void> {
  if (mode === "shared") await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${"da-rate:" + tenantId}, 0))`);
  else await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"da-rate:" + tenantId}, 0))`);
}

/**
 * UAT: a new DA rate may not (a) take effect in or before a month whose payroll is already
 * processed -- it would silently re-price (and could not later be deleted, see
 * processedMonthsUsingRate) -- nor (b) lower the rate in force before it, unless the caller
 * passes allowDecrease. Returns the refusal, or null when the rate may be recorded.
 */
export async function daRateCreateDenial(
  tx: Tx, tenantId: string, body: { effectiveFrom: string; rateBps: number; allowDecrease?: boolean | undefined },
): Promise<{ code: "DA_RATE_BACKDATED" | "DA_RATE_DECREASE"; message: string } | null> {
  const all = await loadDaRates(tx, tenantId);
  const used = await processedMonthsUsingRate(
    tx, tenantId, { id: "", effectiveFrom: body.effectiveFrom, rateBps: body.rateBps, orderRef: null, createdAt: "" }, all,
  );
  if (used.length > 0) {
    return {
      code: "DA_RATE_BACKDATED",
      message: `a DA rate effective ${body.effectiveFrom} would re-price payroll already processed for ${used.join(", ")}; choose an effective date after the last processed month`,
    };
  }
  const prev = [...all].reverse().find((r) => r.effectiveFrom < body.effectiveFrom);
  if (prev && body.rateBps < prev.rateBps && body.allowDecrease !== true) {
    return {
      code: "DA_RATE_DECREASE",
      message: `${body.rateBps / 100}% is below the ${prev.rateBps / 100}% in force from ${prev.effectiveFrom}; DA does not normally fall -- resend with allowDecrease: true to record it deliberately`,
    };
  }
  return null;
}
