/**
 * Raw-SQL access to loans.advances / advance_schedule / advance_recovery_postings. Every function takes an
 * executor so the same code runs inside a consumer transaction (RLS GUC set by the tenant wrapper) or a
 * scopedRead. Bigint columns are selected ::text and decoded with BigInt (no float round trip).
 */
import { sql, type SQL } from "drizzle-orm";
import { minorFromDb } from "../../shared/money.js";
import { DEFAULT_ADVANCE_TYPES, isAdvanceTypeCode, type AdvanceTypeRule } from "./type-rules.js";

export type Ex = { execute: (q: SQL) => Promise<unknown> };
const rowsOf = <T>(r: unknown): T[] => Array.from(r as Iterable<T>);

export interface AdvanceRow {
  id: string; tenantId: string; advanceNo: string; employeeId: string; typeCode: string; status: string;
  purpose: string | null; requestedMinor: bigint; sanctionedMinor: bigint | null;
  principalInstalments: number; interestInstalments: number; interestRateBps: number;
  payLevel: number | null; basicPayMinor: bigint | null; eligibility: unknown;
  principalOutstandingMinor: bigint; interestAccruedMinor: bigint; interestRecoveredMinor: bigint;
  recoveryStartPeriod: string | null; appliedBy: string; sanctionedBy: string | null; sanctionedAt: string | null;
  disbursedBy: string | null; disbursedAt: string | null; closedAt: string | null; closureReason: string | null;
  foreclosureReceiptRef: string | null; createdAt: string;
}

const ADV_COLS = sql.raw(`
  id::text AS id, tenant_id::text AS "tenantId", advance_no AS "advanceNo", employee_id::text AS "employeeId",
  type_code AS "typeCode", status, purpose, requested_minor::text AS "requestedMinor",
  sanctioned_minor::text AS "sanctionedMinor", principal_instalments AS "principalInstalments",
  interest_instalments AS "interestInstalments", interest_rate_bps AS "interestRateBps", pay_level AS "payLevel",
  basic_pay_minor::text AS "basicPayMinor", eligibility, principal_outstanding_minor::text AS "principalOutstandingMinor",
  interest_accrued_minor::text AS "interestAccruedMinor", interest_recovered_minor::text AS "interestRecoveredMinor",
  recovery_start_period AS "recoveryStartPeriod", applied_by::text AS "appliedBy", sanctioned_by::text AS "sanctionedBy",
  sanctioned_at::text AS "sanctionedAt", disbursed_by::text AS "disbursedBy", disbursed_at::text AS "disbursedAt",
  closed_at::text AS "closedAt", closure_reason AS "closureReason", foreclosure_receipt_ref AS "foreclosureReceiptRef",
  created_at::text AS "createdAt"`);

function mapAdvance(r: Record<string, unknown>): AdvanceRow {
  const big = (v: unknown): bigint => minorFromDb(v);
  const bigOrNull = (v: unknown): bigint | null => (v === null || v === undefined ? null : minorFromDb(v));
  return {
    ...(r as unknown as AdvanceRow),
    requestedMinor: big(r.requestedMinor), sanctionedMinor: bigOrNull(r.sanctionedMinor), basicPayMinor: bigOrNull(r.basicPayMinor),
    principalOutstandingMinor: big(r.principalOutstandingMinor), interestAccruedMinor: big(r.interestAccruedMinor),
    interestRecoveredMinor: big(r.interestRecoveredMinor),
  };
}

export async function getAdvance(ex: Ex, tenantId: string, id: string, forUpdate = false): Promise<AdvanceRow | null> {
  const rows = rowsOf<Record<string, unknown>>(await ex.execute(sql`
    SELECT ${ADV_COLS} FROM loans.advances WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid
    ${forUpdate ? sql`FOR UPDATE` : sql``}`));
  return rows[0] ? mapAdvance(rows[0]) : null;
}

export async function listAdvances(ex: Ex, tenantId: string, f: { employeeId?: string | undefined; status?: string | undefined }): Promise<AdvanceRow[]> {
  const rows = rowsOf<Record<string, unknown>>(await ex.execute(sql`
    SELECT ${ADV_COLS} FROM loans.advances
     WHERE tenant_id = ${tenantId}::uuid
       AND (${f.employeeId ?? null}::uuid IS NULL OR employee_id = ${f.employeeId ?? null}::uuid)
       AND (${f.status ?? null}::text IS NULL OR status = ${f.status ?? null})
     ORDER BY created_at DESC LIMIT 200`));
  return rows.map(mapAdvance);
}

/** Effective rule for a type: the tenant's override (replaces the code default wholesale) else the default. */
export async function loadRule(ex: Ex, tenantId: string, code: string): Promise<AdvanceTypeRule | null> {
  const ov = rowsOf<Record<string, unknown>>(await ex.execute(sql`
    SELECT type_code AS "code", name, interest_rate_bps AS "bps", max_principal_minor::text AS "maxP",
           max_basic_multiple AS "mult", max_principal_instalments AS "pi", max_interest_instalments AS "ii",
           one_active_per_type AS "one", active
      FROM loans.advance_type_overrides WHERE tenant_id = ${tenantId}::uuid AND type_code = ${code}`))[0];
  if (ov) {
    return {
      code, name: String(ov.name), interestBearing: Number(ov.bps) > 0, interestRateBps: Number(ov.bps),
      maxPrincipalMinor: ov.maxP === null ? null : minorFromDb(ov.maxP), maxBasicMultiple: ov.mult === null ? null : Number(ov.mult),
      maxPrincipalInstalments: Number(ov.pi), maxInterestInstalments: Number(ov.ii),
      oneActivePerType: Boolean(ov.one), active: Boolean(ov.active), provisional: false,
    };
  }
  return isAdvanceTypeCode(code) ? DEFAULT_ADVANCE_TYPES[code] : null;
}

export async function listRules(ex: Ex, tenantId: string): Promise<AdvanceTypeRule[]> {
  const out: AdvanceTypeRule[] = [];
  const codes = new Set<string>(Object.keys(DEFAULT_ADVANCE_TYPES));
  const extra = rowsOf<{ code: string }>(await ex.execute(sql`SELECT type_code AS code FROM loans.advance_type_overrides WHERE tenant_id = ${tenantId}::uuid`));
  for (const e of extra) codes.add(e.code);
  for (const c of [...codes].sort()) {
    const r = await loadRule(ex, tenantId, c);
    if (r) out.push(r);
  }
  return out;
}

/** Active (applied / sanctioned / disbursed) advances of one type for an employee. */
export async function countActiveOfType(ex: Ex, tenantId: string, employeeId: string, typeCode: string): Promise<number> {
  const r = rowsOf<{ n: string }>(await ex.execute(sql`
    SELECT count(*)::text AS n FROM loans.advances
     WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid AND type_code = ${typeCode}
       AND status IN ('applied','sanctioned','disbursed')`));
  return Number(r[0]?.n ?? 0);
}

/**
 * Monthly recovery the employee already carries: every open flat loan's EMI plus the principal instalment of
 * every other live advance (sanction or request, divided over its instalments, rounded up).
 */
export async function existingMonthlyCommitment(ex: Ex, tenantId: string, employeeId: string, excludeAdvanceId: string | null): Promise<bigint> {
  const loans = rowsOf<{ v: string }>(await ex.execute(sql`
    SELECT COALESCE(SUM(emi_minor), 0)::text AS v FROM loans.payroll_loans
     WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid AND status <> 'closed'`));
  const advs = rowsOf<{ v: string }>(await ex.execute(sql`
    SELECT COALESCE(SUM(((COALESCE(sanctioned_minor, requested_minor) + principal_instalments - 1) / principal_instalments)), 0)::text AS v
      FROM loans.advances
     WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid
       AND status IN ('applied','sanctioned','disbursed')
       AND (${excludeAdvanceId}::uuid IS NULL OR id <> ${excludeAdvanceId}::uuid)`));
  return minorFromDb(loans[0]?.v ?? "0") + minorFromDb(advs[0]?.v ?? "0");
}

export async function latestGrossMinor(ex: Ex, tenantId: string, employeeId: string): Promise<bigint | null> {
  const r = rowsOf<{ v: string }>(await ex.execute(sql`
    SELECT gross_minor::text AS v FROM payroll.payroll_slips
     WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid ORDER BY created_at DESC LIMIT 1`));
  return r[0] ? minorFromDb(r[0].v) : null;
}

/** ADV-<year>-<6-digit seq>; concurrent creates serialise on the counter row. */
export async function allocateAdvanceNo(ex: Ex, tenantId: string): Promise<string> {
  const year = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric" }).format(new Date()));
  const r = rowsOf<{ last_seq: number }>(await ex.execute(sql`
    INSERT INTO loans.advance_number_counters (tenant_id, year, last_seq) VALUES (${tenantId}::uuid, ${year}, 1)
    ON CONFLICT (tenant_id, year) DO UPDATE SET last_seq = loans.advance_number_counters.last_seq + 1
    RETURNING last_seq`));
  return `ADV-${year}-${String(r[0]!.last_seq).padStart(6, "0")}`;
}

export interface ScheduleDbRow {
  id: string; seq: number; kind: "principal" | "interest"; duePeriod: string; amountMinor: bigint;
  interestAccruedMinor: bigint; immediate: boolean; deductedMinor: bigint; status: string;
}

export async function getSchedule(ex: Ex, tenantId: string, advanceId: string): Promise<ScheduleDbRow[]> {
  const rows = rowsOf<Record<string, unknown>>(await ex.execute(sql`
    SELECT id::text AS id, seq, kind, due_period AS "duePeriod", amount_minor::text AS "amountMinor",
           interest_accrued_minor::text AS "interestAccruedMinor", immediate, deducted_minor::text AS "deductedMinor", status
      FROM loans.advance_schedule WHERE tenant_id = ${tenantId}::uuid AND advance_id = ${advanceId}::uuid ORDER BY seq`));
  return rows.map((r) => ({
    ...(r as unknown as ScheduleDbRow),
    amountMinor: minorFromDb(r.amountMinor), interestAccruedMinor: minorFromDb(r.interestAccruedMinor), deductedMinor: minorFromDb(r.deductedMinor),
  }));
}

/**
 * Re-derive every balance of one advance from its recovery postings (the ledger of record), close it when
 * nothing is left to recover, and re-open it when an unwound run puts recovery back. Used by both the payroll
 * run (apply) and the run unwind, so the two can never drift.
 */
export async function recomputeAdvance(ex: Ex, tenantId: string, advanceId: string): Promise<void> {
  await ex.execute(sql`
    UPDATE loans.advance_schedule s
       SET deducted_minor = COALESCE((SELECT SUM(p.amount_minor) FROM loans.advance_recovery_postings p WHERE p.schedule_id = s.id), 0),
           status = CASE
             WHEN s.status = 'foreclosed' THEN 'foreclosed'
             WHEN COALESCE((SELECT SUM(p.amount_minor) FROM loans.advance_recovery_postings p WHERE p.schedule_id = s.id), 0) >= s.amount_minor THEN 'done'
             ELSE 'pending' END
     WHERE s.tenant_id = ${tenantId}::uuid AND s.advance_id = ${advanceId}::uuid`);
  await ex.execute(sql`
    UPDATE loans.advances a
       SET principal_outstanding_minor = GREATEST(0, COALESCE(a.sanctioned_minor, 0)
             - COALESCE((SELECT SUM(p.amount_minor) FROM loans.advance_recovery_postings p WHERE p.advance_id = a.id AND p.kind = 'principal'), 0)),
           interest_recovered_minor = COALESCE((SELECT SUM(p.amount_minor) FROM loans.advance_recovery_postings p WHERE p.advance_id = a.id AND p.kind = 'interest'), 0),
           interest_accrued_minor = GREATEST(
             COALESCE((SELECT SUM(s.interest_accrued_minor) FROM loans.advance_schedule s WHERE s.advance_id = a.id AND s.kind = 'principal' AND s.status = 'done'), 0)
             + COALESCE((SELECT SUM(s.amount_minor) FROM loans.advance_schedule s WHERE s.advance_id = a.id AND s.kind = 'interest' AND s.immediate), 0),
             COALESCE((SELECT SUM(p.amount_minor) FROM loans.advance_recovery_postings p WHERE p.advance_id = a.id AND p.kind = 'interest'), 0)),
           updated_at = now(), version = a.version + 1
     WHERE a.id = ${advanceId}::uuid AND a.tenant_id = ${tenantId}::uuid`);
  await ex.execute(sql`
    UPDATE loans.advances a
       SET status = 'closed', closed_at = now(),
           closure_reason = CASE WHEN a.foreclosure_receipt_ref IS NOT NULL
                                   OR EXISTS (SELECT 1 FROM loans.advance_schedule s WHERE s.advance_id = a.id AND s.immediate)
                                 THEN 'foreclosed' ELSE 'recovered' END
     WHERE a.id = ${advanceId}::uuid AND a.tenant_id = ${tenantId}::uuid AND a.status = 'disbursed'
       AND a.principal_outstanding_minor = 0
       AND NOT EXISTS (SELECT 1 FROM loans.advance_schedule s WHERE s.advance_id = a.id AND s.status = 'pending')`);
  await ex.execute(sql`
    UPDATE loans.advances a SET status = 'disbursed', closed_at = NULL, closure_reason = NULL
     WHERE a.id = ${advanceId}::uuid AND a.tenant_id = ${tenantId}::uuid AND a.status = 'closed'
       AND (a.principal_outstanding_minor > 0
            OR EXISTS (SELECT 1 FROM loans.advance_schedule s WHERE s.advance_id = a.id AND s.status = 'pending'))`);
}

export const advisoryLock = (ex: Ex, key: string): Promise<unknown> =>
  ex.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
