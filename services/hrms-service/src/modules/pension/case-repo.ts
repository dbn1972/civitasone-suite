import { and, desc, eq, sql } from "drizzle-orm";
import type { db } from "../../shared/db.js";
import { hrmsPensionCases, hrmsPensionPpo, hrmsPensionRevisions, hrmsFamilyPensionAwards, hrmsPensionPpoCounters, type PensionCaseRow } from "./case-schema.js";
import type { CaseBenefits } from "./case-engine.js";

export type Reader = Pick<typeof db, "select">;
export type Writer = Pick<typeof db, "select" | "insert" | "update">;

/** Recursively convert bigint -> string (and Date -> ISO) for JSON. */
export function jsonSafe(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (Array.isArray(v)) return v.map(jsonSafe);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = jsonSafe(val);
    return out;
  }
  return v;
}

/** The computed columns of a case row from the engine result (one mapping, used by open and recalculate). */
export function benefitColumns(b: CaseBenefits) {
  return {
    avgEmolumentsMinor: b.avgEmolumentsMinor,
    qualifyingHalfYears: b.qualifyingHalfYears, weightageHalfYears: b.weightageHalfYears, qualifyingYears: String(b.qualifyingYears),
    eligible: b.eligible, ineligibleReason: b.ineligibleReason,
    monthlyPensionMinor: b.monthlyPensionMinor, commutePct: String(b.commutePct), commutedMonthlyMinor: b.commutedMonthlyMinor,
    commutedValueMinor: b.commutedValueMinor, residualPensionMinor: b.residualPensionMinor, commutationRestoreOn: b.commutationRestoreOn,
    dcrgMinor: b.dcrgMinor, elEncashmentMinor: b.elEncashmentMinor,
    familyPensionNormalMinor: b.familyPensionNormalMinor, familyPensionEnhancedMinor: b.familyPensionEnhancedMinor,
    breakdown: jsonSafe({
      retirementType: b.retirementType, pensionRule: b.pensionRule, warnings: b.warnings, commutationFactor: b.commutationFactor,
      dcrgCappedBy: b.dcrgCappedBy, definedBenefit: b.definedBenefit, engine: b.base,
    }) as Record<string, unknown>,
  };
}

export async function findCase(tx: Reader, tenantId: string, id: string, lock = false): Promise<PensionCaseRow | null> {
  const q = tx.select().from(hrmsPensionCases).where(and(eq(hrmsPensionCases.tenantId, tenantId), eq(hrmsPensionCases.id, id))).limit(1);
  const rows = await (lock ? q.for("update") : q);
  return rows[0] ?? null;
}

export async function findCaseByEmployee(tx: Reader, tenantId: string, employeeId: string): Promise<PensionCaseRow | null> {
  const rows = await tx.select().from(hrmsPensionCases).where(and(eq(hrmsPensionCases.tenantId, tenantId), eq(hrmsPensionCases.employeeId, employeeId))).limit(1);
  return rows[0] ?? null;
}

export async function listCases(tx: Reader, tenantId: string, f: { employeeId?: string | undefined; status?: string | undefined }, limit = 200): Promise<PensionCaseRow[]> {
  const conds = [eq(hrmsPensionCases.tenantId, tenantId)];
  if (f.employeeId) conds.push(eq(hrmsPensionCases.employeeId, f.employeeId));
  if (f.status) conds.push(eq(hrmsPensionCases.status, f.status));
  return tx.select().from(hrmsPensionCases).where(and(...conds)).orderBy(desc(hrmsPensionCases.createdAt)).limit(limit);
}

export async function findPpo(tx: Reader, tenantId: string, caseId: string) {
  const rows = await tx.select().from(hrmsPensionPpo).where(and(eq(hrmsPensionPpo.tenantId, tenantId), eq(hrmsPensionPpo.caseId, caseId))).limit(1);
  return rows[0] ?? null;
}

export async function listRevisions(tx: Reader, tenantId: string, caseId: string) {
  return tx.select().from(hrmsPensionRevisions).where(and(eq(hrmsPensionRevisions.tenantId, tenantId), eq(hrmsPensionRevisions.caseId, caseId))).orderBy(hrmsPensionRevisions.effectiveFrom);
}

export async function findRevision(tx: Reader, tenantId: string, id: string, lock = false) {
  const q = tx.select().from(hrmsPensionRevisions).where(and(eq(hrmsPensionRevisions.tenantId, tenantId), eq(hrmsPensionRevisions.id, id))).limit(1);
  const rows = await (lock ? q.for("update") : q);
  return rows[0] ?? null;
}

export async function findFamilyAward(tx: Reader, tenantId: string, id: string, lock = false) {
  const q = tx.select().from(hrmsFamilyPensionAwards).where(and(eq(hrmsFamilyPensionAwards.tenantId, tenantId), eq(hrmsFamilyPensionAwards.id, id))).limit(1);
  const rows = await (lock ? q.for("update") : q);
  return rows[0] ?? null;
}

export async function listFamilyAwards(tx: Reader, tenantId: string, employeeId?: string) {
  const where = employeeId ? and(eq(hrmsFamilyPensionAwards.tenantId, tenantId), eq(hrmsFamilyPensionAwards.employeeId, employeeId)) : eq(hrmsFamilyPensionAwards.tenantId, tenantId);
  return tx.select().from(hrmsFamilyPensionAwards).where(where).orderBy(desc(hrmsFamilyPensionAwards.createdAt)).limit(200);
}

/** Next PPO sequence for (tenant, year): an atomic upsert, so two concurrent sanctions never share a number. */
export async function nextPpoSeq(tx: Writer, tenantId: string, year: number): Promise<number> {
  const rows = await tx.insert(hrmsPensionPpoCounters).values({ tenantId, year, lastSeq: 1 })
    .onConflictDoUpdate({ target: [hrmsPensionPpoCounters.tenantId, hrmsPensionPpoCounters.year], set: { lastSeq: sql`${hrmsPensionPpoCounters.lastSeq} + 1` } })
    .returning({ seq: hrmsPensionPpoCounters.lastSeq });
  return rows[0]!.seq;
}
