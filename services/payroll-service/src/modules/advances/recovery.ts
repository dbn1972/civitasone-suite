/**
 * Payroll-run integration for government advances. processPayrollRun (payroll/consumer.ts) calls
 * collectDueRecoveries once per employee to learn what is due this period (one ADVANCE_RECOVERY deduction),
 * then applyRecoveries with the amount the slip ACTUALLY withheld after the statutory / protected-net cap
 * (an unrecovered remainder stays pending and is collected by a later run). unwindRunRecoveries reverses a
 * rejected / reverted run. The schedule rows are the per-period recovery record; postings are the ledger.
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { minorFromDb } from "../../shared/money.js";
import { recomputeAdvance, type Ex } from "./repo.js";

const rowsOf = <T>(r: unknown): T[] => Array.from(r as Iterable<T>);

export interface DueRecovery {
  scheduleId: string; advanceId: string; kind: "principal" | "interest"; seq: number; duePeriod: string;
  /** Still to recover on this row (amount less what earlier runs already took), paise. */
  remainingMinor: bigint;
}

/**
 * Pending rows due in or before `period` for a disbursed advance of the employee, locked for update. Interest
 * rows fall due only once no principal row of the advance is still pending (principal first), unless the row
 * came from a foreclosure (immediate). Ordered by advance then instalment so allocation is deterministic.
 */
export async function collectDueRecoveries(ex: Ex, tenantId: string, employeeId: string, period: string): Promise<DueRecovery[]> {
  const rows = rowsOf<Record<string, unknown>>(await ex.execute(sql`
    SELECT s.id::text AS "scheduleId", s.advance_id::text AS "advanceId", s.kind, s.seq, s.due_period AS "duePeriod",
           (s.amount_minor - s.deducted_minor)::text AS "remainingMinor"
      FROM loans.advance_schedule s
      JOIN loans.advances a ON a.id = s.advance_id
     WHERE s.tenant_id = ${tenantId}::uuid AND a.employee_id = ${employeeId}::uuid
       AND a.status = 'disbursed' AND s.status = 'pending' AND s.due_period <= ${period}
       AND (s.kind = 'principal' OR s.immediate
            OR NOT EXISTS (SELECT 1 FROM loans.advance_schedule p WHERE p.advance_id = s.advance_id AND p.kind = 'principal' AND p.status = 'pending'))
     ORDER BY s.advance_id, s.seq
       FOR UPDATE OF s`));
  return rows.map((r) => ({
    scheduleId: String(r.scheduleId), advanceId: String(r.advanceId), kind: r.kind as "principal" | "interest",
    seq: Number(r.seq), duePeriod: String(r.duePeriod), remainingMinor: minorFromDb(r.remainingMinor),
  }));
}

export interface AppliedRecovery { advanceId: string; principalMinor: bigint; interestMinor: bigint; closed: boolean }

/** Allocate what the slip withheld across the due rows in order; write the postings; re-derive the advances. */
export async function applyRecoveries(
  ex: Ex,
  p: { tenantId: string; runId: string; actorId: string; period: string; due: DueRecovery[]; appliedMinor: bigint },
): Promise<AppliedRecovery[]> {
  let left = p.appliedMinor;
  const byAdvance = new Map<string, AppliedRecovery>();
  for (const d of p.due) {
    if (left <= 0n) break;
    const take = d.remainingMinor <= left ? d.remainingMinor : left;
    if (take <= 0n) continue;
    left -= take;
    await ex.execute(sql`
      INSERT INTO loans.advance_recovery_postings (id, tenant_id, advance_id, schedule_id, run_id, kind, amount_minor, period, source, created_by)
      VALUES (${randomUUID()}::uuid, ${p.tenantId}::uuid, ${d.advanceId}::uuid, ${d.scheduleId}::uuid, ${p.runId}::uuid,
              ${d.kind}, ${take.toString()}::bigint, ${p.period}, 'payroll', ${p.actorId}::uuid)`);
    const cur = byAdvance.get(d.advanceId) ?? { advanceId: d.advanceId, principalMinor: 0n, interestMinor: 0n, closed: false };
    if (d.kind === "principal") cur.principalMinor += take; else cur.interestMinor += take;
    byAdvance.set(d.advanceId, cur);
  }
  for (const a of byAdvance.values()) {
    await recomputeAdvance(ex, p.tenantId, a.advanceId);
    const st = rowsOf<{ status: string }>(await ex.execute(sql`SELECT status FROM loans.advances WHERE id = ${a.advanceId}::uuid`));
    a.closed = st[0]?.status === "closed";
  }
  return [...byAdvance.values()];
}

export interface UnwoundAdvanceRecovery { advanceId: string; amountMinor: string }

/**
 * Delete the run's postings and re-derive the touched advances (a closed one re-opens). Idempotent.
 * If the advance was foreclosed after this run, the run's schedule row no longer collects (it is 'foreclosed'),
 * so the restored amount is re-queued as an immediate row; otherwise the advance would re-open with an
 * outstanding balance and nothing left to recover it.
 */
export async function unwindRunRecoveries(ex: Ex, tenantId: string, runId: string): Promise<UnwoundAdvanceRecovery[]> {
  const stranded = rowsOf<{ advanceId: string; kind: string; amount: string; period: string }>(await ex.execute(sql`
    SELECT p.advance_id::text AS "advanceId", p.kind, SUM(p.amount_minor)::text AS amount, MIN(p.period) AS period
      FROM loans.advance_recovery_postings p
      JOIN loans.advance_schedule s ON s.id = p.schedule_id
     WHERE p.tenant_id = ${tenantId}::uuid AND p.run_id = ${runId}::uuid AND s.status = 'foreclosed'
     GROUP BY p.advance_id, p.kind`));
  const deleted = rowsOf<{ advanceId: string; amount: string }>(await ex.execute(sql`
    DELETE FROM loans.advance_recovery_postings
     WHERE tenant_id = ${tenantId}::uuid AND run_id = ${runId}::uuid
    RETURNING advance_id::text AS "advanceId", amount_minor::text AS amount`));
  for (const s of stranded) {
    const seq = rowsOf<{ m: number }>(await ex.execute(sql`SELECT COALESCE(MAX(seq), 0)::int AS m FROM loans.advance_schedule WHERE advance_id = ${s.advanceId}::uuid`))[0]!.m;
    await ex.execute(sql`
      INSERT INTO loans.advance_schedule (tenant_id, advance_id, seq, kind, due_period, amount_minor, immediate)
      VALUES (${tenantId}::uuid, ${s.advanceId}::uuid, ${seq + 1}, ${s.kind}, ${s.period}, ${s.amount}::bigint, true)`);
  }
  const totals = new Map<string, bigint>();
  for (const d of deleted) totals.set(d.advanceId, (totals.get(d.advanceId) ?? 0n) + BigInt(d.amount));
  for (const id of totals.keys()) await recomputeAdvance(ex, tenantId, id);
  return [...totals].map(([advanceId, amt]) => ({ advanceId, amountMinor: amt.toString() }));
}
