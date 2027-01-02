/**
 * Effective-dated leave policy versions -- the DB half. Reads take a transaction-like handle so a consumer
 * can run them inside its own transaction (a nested scopedRead() inside db.transaction() can deadlock the
 * pool -- see employee/repo.ts findByIdTx); the `...AsOf` convenience opens its own tenant-scoped read.
 */
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { LEAVE_POLICIES } from "./catalogue.js";
import type { db } from "../../shared/db.js";
import { scopedRead } from "../../shared/db.js";
import { hrmsLeavePolicies, type LeavePolicyVersionRow } from "./policy-version-schema.js";
import {
  baselineVersion, pickEffectiveVersion, accrualConfigFrom, BASELINE_ACCRUAL_CONFIG,
  type LeavePolicyVersion, type AccrualConfig, type AccrualFrequency, type EncashmentRule, type PolicyStatus, type PolicySource,
} from "./policy-version.js";

export type Reader = Pick<typeof db, "select">;

export function rowToVersion(r: LeavePolicyVersionRow): LeavePolicyVersion {
  return {
    id: r.id, leaveTypeCode: r.leaveTypeCode, effectiveFrom: String(r.effectiveFrom),
    status: r.status as PolicyStatus, source: r.source as PolicySource,
    accrualFrequency: r.accrualFrequency as AccrualFrequency,
    accrualPerPeriod: Number(r.accrualPerPeriod), accrualPerCompletedMonth: Number(r.accrualPerCompletedMonth),
    maxDaysPerYear: r.maxDaysPerYear, maxAccumulation: r.maxAccumulation, carryForward: r.carryForward,
    carryForwardCap: r.carryForwardCap ?? null,
    encashmentRule: r.encashmentRule as EncashmentRule, encashmentMaxDays: r.encashmentMaxDays,
    minServiceMonths: r.minServiceMonths, countMethod: r.countMethod === "working_days" ? "working_days" : "calendar",
    maxContinuousDays: r.maxContinuousDays, sandwichRule: r.sandwichRule, prefixSuffixRule: r.prefixSuffixRule,
    halfPayConversionRatio: r.halfPayConversionRatio == null ? null : Number(r.halfPayConversionRatio),
  };
}

export function baselineFor(code: string): LeavePolicyVersion {
  return baselineVersion(code, LEAVE_POLICIES.find((p) => p.code === code));
}

export async function listVersionsTx(tx: Reader, tenantId: string, code?: string): Promise<Array<LeavePolicyVersion & { requestedBy: string | null; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; reason: string | null }>> {
  const where = code
    ? and(eq(hrmsLeavePolicies.tenantId, tenantId), eq(hrmsLeavePolicies.leaveTypeCode, code))
    : eq(hrmsLeavePolicies.tenantId, tenantId);
  const rows = await tx.select().from(hrmsLeavePolicies).where(where)
    .orderBy(asc(hrmsLeavePolicies.leaveTypeCode), asc(hrmsLeavePolicies.effectiveFrom), asc(hrmsLeavePolicies.createdAt));
  return rows.map((r) => ({
    ...rowToVersion(r), requestedBy: r.requestedBy, decidedBy: r.decidedBy ?? null,
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null, decisionNote: r.decisionNote ?? null, reason: r.reason ?? null,
  }));
}

/**
 * The version in force for (tenant, code) on `asOf`: the approved row with the greatest effective_from <= asOf,
 * else the in-code baseline (so a tenant with no rows behaves exactly as before).
 */
export async function resolveVersionAsOfTx(tx: Reader, tenantId: string, code: string, asOf: string): Promise<LeavePolicyVersion> {
  const rows = await tx.select().from(hrmsLeavePolicies).where(and(
    eq(hrmsLeavePolicies.tenantId, tenantId), eq(hrmsLeavePolicies.leaveTypeCode, code),
    eq(hrmsLeavePolicies.status, "approved"), sql`${hrmsLeavePolicies.effectiveFrom} <= ${asOf.slice(0, 10)}::date`,
  )).orderBy(desc(hrmsLeavePolicies.effectiveFrom)).limit(1);
  const found = rows[0] ? pickEffectiveVersion([rowToVersion(rows[0])], asOf) : null;
  return found ?? baselineFor(code);
}

export function resolveVersionAsOf(tenantId: string, code: string, asOf: string): Promise<LeavePolicyVersion> {
  return scopedRead((tx) => resolveVersionAsOfTx(tx, tenantId, code, asOf));
}

/** EL / HPL / CL accrual parameters in force on the credit date (defaults = the old hard-coded constants). */
export async function resolveAccrualConfigTx(tx: Reader, tenantId: string, asOf: string): Promise<AccrualConfig> {
  try {
    const [EL, HPL, CL] = await Promise.all([
      resolveVersionAsOfTx(tx, tenantId, "EL", asOf), resolveVersionAsOfTx(tx, tenantId, "HPL", asOf), resolveVersionAsOfTx(tx, tenantId, "CL", asOf),
    ]);
    return accrualConfigFrom({ EL, HPL, CL });
  } catch {
    return BASELINE_ACCRUAL_CONFIG;
  }
}

/** Latest non-rejected effective_from for a code (the baseline counts), so a new version must come strictly after it. */
export async function latestEffectiveFromTx(tx: Reader, tenantId: string, code: string): Promise<string> {
  const rows = await tx.select({ d: hrmsLeavePolicies.effectiveFrom }).from(hrmsLeavePolicies).where(and(
    eq(hrmsLeavePolicies.tenantId, tenantId), eq(hrmsLeavePolicies.leaveTypeCode, code), ne(hrmsLeavePolicies.status, "rejected"),
  )).orderBy(desc(hrmsLeavePolicies.effectiveFrom)).limit(1);
  return rows[0] ? String(rows[0].d) : baselineFor(code).effectiveFrom;
}

export async function findVersionRow(tx: Reader, tenantId: string, id: string, lock = false): Promise<LeavePolicyVersionRow | null> {
  const q = tx.select().from(hrmsLeavePolicies).where(and(eq(hrmsLeavePolicies.tenantId, tenantId), eq(hrmsLeavePolicies.id, id))).limit(1);
  const rows = await (lock ? q.for("update") : q);
  return rows[0] ?? null;
}
