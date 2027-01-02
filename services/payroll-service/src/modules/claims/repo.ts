/** Raw-SQL access to claims.claims / claim_number_counters / entitlement_overrides (tenant GUC set by the caller's transaction). */
import { sql, type SQL } from "drizzle-orm";
import { minorFromDb } from "../../shared/money.js";
import type { EntitlementRule } from "./entitlement-rules.js";
import type { ClaimType, PriorUsage } from "./entitlement.js";

export type Ex = { execute: (q: SQL) => Promise<unknown> };
const rowsOf = <T>(r: unknown): T[] => Array.from(r as Iterable<T>);

export interface ClaimRow {
  id: string; claimNo: string; employeeId: string; claimType: ClaimType; status: string; payLevel: number;
  details: Record<string, unknown>; claimedMinor: bigint; entitlementMinor: bigint; entitlementBreakdown: unknown;
  approvedMinor: bigint | null; blockYear: string | null; academicYear: string | null; childRef: string | null;
  submittedBy: string; verifiedBy: string | null; verifiedAt: string | null; sanctionedBy: string | null; sanctionedAt: string | null;
  paymentPeriod: string | null; reimbursementId: string | null; createdAt: string;
}

const COLS = sql.raw(`
  id::text AS id, claim_no AS "claimNo", employee_id::text AS "employeeId", claim_type AS "claimType", status,
  pay_level AS "payLevel", details, claimed_minor::text AS "claimedMinor", entitlement_minor::text AS "entitlementMinor",
  entitlement_breakdown AS "entitlementBreakdown", approved_minor::text AS "approvedMinor", block_year AS "blockYear",
  academic_year AS "academicYear", child_ref AS "childRef", submitted_by::text AS "submittedBy", verified_by::text AS "verifiedBy",
  verified_at::text AS "verifiedAt", sanctioned_by::text AS "sanctionedBy", sanctioned_at::text AS "sanctionedAt",
  payment_period AS "paymentPeriod", reimbursement_id::text AS "reimbursementId", created_at::text AS "createdAt"`);

function map(r: Record<string, unknown>): ClaimRow {
  return {
    ...(r as unknown as ClaimRow),
    claimedMinor: minorFromDb(r.claimedMinor), entitlementMinor: minorFromDb(r.entitlementMinor),
    approvedMinor: r.approvedMinor === null ? null : minorFromDb(r.approvedMinor),
  };
}

export async function getClaim(ex: Ex, tenantId: string, id: string, forUpdate = false): Promise<ClaimRow | null> {
  const rows = rowsOf<Record<string, unknown>>(await ex.execute(sql`
    SELECT ${COLS} FROM claims.claims WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid ${forUpdate ? sql`FOR UPDATE` : sql``}`));
  return rows[0] ? map(rows[0]) : null;
}

export async function listClaims(ex: Ex, tenantId: string, f: { employeeId?: string | undefined; status?: string | undefined; claimType?: string | undefined }): Promise<ClaimRow[]> {
  const rows = rowsOf<Record<string, unknown>>(await ex.execute(sql`
    SELECT ${COLS} FROM claims.claims WHERE tenant_id = ${tenantId}::uuid
       AND (${f.employeeId ?? null}::uuid IS NULL OR employee_id = ${f.employeeId ?? null}::uuid)
       AND (${f.status ?? null}::text IS NULL OR status = ${f.status ?? null})
       AND (${f.claimType ?? null}::text IS NULL OR claim_type = ${f.claimType ?? null})
     ORDER BY created_at DESC LIMIT 200`));
  return rows.map(map);
}

export async function loadOverrides(ex: Ex, tenantId: string): Promise<EntitlementRule[]> {
  const rows = rowsOf<Record<string, unknown>>(await ex.execute(sql`
    SELECT rule_code AS "ruleCode", pay_level_from AS "from", pay_level_to AS "to", value::text AS value, text_value AS "textValue"
      FROM claims.entitlement_overrides WHERE tenant_id = ${tenantId}::uuid ORDER BY rule_code, pay_level_from`));
  return rows.map((r) => ({
    ruleCode: String(r.ruleCode), payLevelFrom: Number(r.from), payLevelTo: Number(r.to),
    value: r.value === null ? null : minorFromDb(r.value), textValue: r.textValue === null ? null : String(r.textValue),
  }));
}

/** What the employee has already used in the same LTC block / CEA academic year (excluding one claim, for re-checks). */
export async function priorUsage(
  ex: Ex, tenantId: string, employeeId: string,
  f: { blockYear: string | null; academicYear: string | null; childRef: string | null; excludeId: string | null },
): Promise<PriorUsage> {
  const ltc = rowsOf<{ t: string; n: string }>(await ex.execute(sql`
    SELECT details->>'journeyType' AS t, count(*)::text AS n FROM claims.claims
     WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid AND claim_type = 'ltc' AND status <> 'rejected'
       AND block_year = ${f.blockYear} AND (${f.excludeId}::uuid IS NULL OR id <> ${f.excludeId}::uuid) GROUP BY 1`));
  const cea = rowsOf<{ n: string }>(await ex.execute(sql`
    SELECT count(DISTINCT child_ref)::text AS n FROM claims.claims
     WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid AND claim_type = 'cea' AND status <> 'rejected'
       AND academic_year = ${f.academicYear} AND child_ref <> ${f.childRef ?? ""}
       AND (${f.excludeId}::uuid IS NULL OR id <> ${f.excludeId}::uuid)`));
  const same = rowsOf<{ n: string }>(await ex.execute(sql`
    SELECT count(*)::text AS n FROM claims.claims
     WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid AND claim_type = 'cea' AND status <> 'rejected'
       AND academic_year = ${f.academicYear} AND child_ref = ${f.childRef ?? ""}
       AND (${f.excludeId}::uuid IS NULL OR id <> ${f.excludeId}::uuid)`));
  const n = (t: string): number => Number(ltc.find((r) => r.t === t)?.n ?? 0);
  return {
    ltcHometownInBlock: n("hometown"), ltcAllIndiaInBlock: n("all_india"),
    ceaOtherChildrenInYear: Number(cea[0]?.n ?? 0), ceaThisChildInYear: Number(same[0]?.n ?? 0),
  };
}

export async function allocateClaimNo(ex: Ex, tenantId: string): Promise<string> {
  const year = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric" }).format(new Date()));
  const r = rowsOf<{ last_seq: number }>(await ex.execute(sql`
    INSERT INTO claims.claim_number_counters (tenant_id, year, last_seq) VALUES (${tenantId}::uuid, ${year}, 1)
    ON CONFLICT (tenant_id, year) DO UPDATE SET last_seq = claims.claim_number_counters.last_seq + 1 RETURNING last_seq`));
  return `CLM-${year}-${String(r[0]!.last_seq).padStart(6, "0")}`;
}

export const advisoryLock = (ex: Ex, key: string): Promise<unknown> => ex.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
