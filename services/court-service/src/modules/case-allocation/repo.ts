import { eq, and, asc, desc, inArray, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { cases, caseParties } from "../case-registry/schema.js";
import {
  courtCaseAllocation, courtAllocationDecision, courtAllocationSequence, courtAllocationRecusal, courtConflictRule,
} from "./schema.js";
import type { AllocationRow, DecisionRow, RecusalRow, ConflictRuleRow } from "./schema.js";
import { ACTIVE_STATUSES } from "./domain.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
export type { AllocationRow, DecisionRow, RecusalRow, ConflictRuleRow };

// ─── Case (read-only, ids/attributes only — no coupling to case-registry logic) ─────────────

export async function getCaseBasicsTx(tx: Writer, tenantId: string, caseId: string): Promise<{ id: string; courtId: string | null; caseType: string | null } | undefined> {
  const rows = await tx.select({ id: cases.id, courtId: cases.courtId, caseType: cases.caseType })
    .from(cases).where(and(eq(cases.tenantId, tenantId), eq(cases.id, caseId))).limit(1);
  return rows[0];
}

export async function listCasePartyIdsTx(tx: Writer, tenantId: string, caseId: string): Promise<string[]> {
  const rows = await tx.select({ id: caseParties.id }).from(caseParties)
    .where(and(eq(caseParties.tenantId, tenantId), eq(caseParties.caseId, caseId)));
  return rows.map((r: { id: string }) => r.id);
}

// ─── Allocations ────────────────────────────────────────────────────────────────

export async function getAllocationTx(tx: Writer, tenantId: string, id: string): Promise<AllocationRow | undefined> {
  const rows = await tx.select().from(courtCaseAllocation)
    .where(and(eq(courtCaseAllocation.tenantId, tenantId), eq(courtCaseAllocation.id, id))).limit(1);
  return rows[0];
}
export async function getAllocation(tenantId: string, id: string): Promise<AllocationRow | undefined> {
  return scopedRead((tx) => getAllocationTx(tx, tenantId, id));
}

export async function getActiveAllocationForCaseTx(tx: Writer, tenantId: string, caseId: string): Promise<AllocationRow | undefined> {
  const rows = await tx.select().from(courtCaseAllocation).where(and(
    eq(courtCaseAllocation.tenantId, tenantId), eq(courtCaseAllocation.caseId, caseId),
    inArray(courtCaseAllocation.status, [...ACTIVE_STATUSES]),
  )).limit(1);
  return rows[0];
}

export async function countAllocationsForCaseTx(tx: Writer, tenantId: string, caseId: string): Promise<number> {
  const rows = await tx.select({ n: sql<number>`count(*)::int` }).from(courtCaseAllocation)
    .where(and(eq(courtCaseAllocation.tenantId, tenantId), eq(courtCaseAllocation.caseId, caseId)));
  return rows[0]?.n ?? 0;
}

export async function insertAllocation(tx: Writer, row: typeof courtCaseAllocation.$inferInsert): Promise<void> {
  await tx.insert(courtCaseAllocation).values(row).onConflictDoNothing({ target: courtCaseAllocation.id });
}

export async function listAllocations(
  tenantId: string,
  f: { caseId?: string | undefined; officerId?: string | undefined; status?: string | undefined; limit: number; offset: number },
): Promise<AllocationRow[]> {
  return scopedRead((tx) => tx.select().from(courtCaseAllocation).where(and(
    eq(courtCaseAllocation.tenantId, tenantId),
    f.caseId ? eq(courtCaseAllocation.caseId, f.caseId) : undefined,
    f.officerId ? eq(courtCaseAllocation.officerId, f.officerId) : undefined,
    f.status ? eq(courtCaseAllocation.status, f.status) : undefined,
  )).orderBy(desc(courtCaseAllocation.allocatedAt), asc(courtCaseAllocation.id)).limit(f.limit).offset(f.offset));
}

// ─── Decision log (append-only) ─────────────────────────────────────────────────

export async function latestDecisionForCaseTx(tx: Writer, tenantId: string, caseId: string): Promise<{ caseSeq: number; decisionHash: string } | undefined> {
  const rows = await tx.select({ caseSeq: courtAllocationDecision.caseSeq, decisionHash: courtAllocationDecision.decisionHash })
    .from(courtAllocationDecision)
    .where(and(eq(courtAllocationDecision.tenantId, tenantId), eq(courtAllocationDecision.caseId, caseId)))
    .orderBy(desc(courtAllocationDecision.caseSeq)).limit(1);
  return rows[0];
}

export async function insertDecision(tx: Writer, row: typeof courtAllocationDecision.$inferInsert): Promise<void> {
  // Plain INSERT on purpose: two tx that computed the same case_seq must FAIL LOUDLY on the unique
  // (tenant, case, case_seq) constraint — a silent no-op would fork/skip the hash chain.
  await tx.insert(courtAllocationDecision).values(row);
}

export async function getDecisionByCaseSeq(tenantId: string, caseId: string, caseSeq: number): Promise<DecisionRow | undefined> {
  return scopedRead(async (tx) => (await tx.select().from(courtAllocationDecision).where(and(
    eq(courtAllocationDecision.tenantId, tenantId), eq(courtAllocationDecision.caseId, caseId), eq(courtAllocationDecision.caseSeq, caseSeq))).limit(1))[0]);
}

export async function getDecisionTx(tx: Writer, tenantId: string, id: string): Promise<DecisionRow | undefined> {
  return (await tx.select().from(courtAllocationDecision)
    .where(and(eq(courtAllocationDecision.tenantId, tenantId), eq(courtAllocationDecision.id, id))).limit(1))[0];
}

export async function getDecision(tenantId: string, id: string): Promise<DecisionRow | undefined> {
  return scopedRead(async (tx) => (await tx.select().from(courtAllocationDecision)
    .where(and(eq(courtAllocationDecision.tenantId, tenantId), eq(courtAllocationDecision.id, id))).limit(1))[0]);
}

export async function listDecisionsForCase(tenantId: string, caseId: string): Promise<DecisionRow[]> {
  return scopedRead((tx) => tx.select().from(courtAllocationDecision)
    .where(and(eq(courtAllocationDecision.tenantId, tenantId), eq(courtAllocationDecision.caseId, caseId)))
    .orderBy(asc(courtAllocationDecision.caseSeq)));
}

export async function listDecisionsForAllocation(tenantId: string, allocationId: string): Promise<DecisionRow[]> {
  return scopedRead((tx) => tx.select().from(courtAllocationDecision)
    .where(and(eq(courtAllocationDecision.tenantId, tenantId), eq(courtAllocationDecision.allocationId, allocationId)))
    .orderBy(asc(courtAllocationDecision.caseSeq)));
}

// ─── Round-robin pool counter ───────────────────────────────────────────────────

/**
 * Atomically consume one slot of a round-robin pool: returns the counter value BEFORE the
 * increment (0 for the first allocation in a pool). Single-statement upsert ⇒ race-free.
 */
export async function consumeSequenceTx(tx: Writer, tenantId: string, poolKey: string): Promise<number> {
  const rows = await tx.insert(courtAllocationSequence).values({ tenantId, poolKey, counter: 1 })
    .onConflictDoUpdate({
      target: [courtAllocationSequence.tenantId, courtAllocationSequence.poolKey],
      set: { counter: sql`${courtAllocationSequence.counter} + 1`, updatedAt: new Date() },
    }).returning({ counter: courtAllocationSequence.counter });
  return Number(rows[0]!.counter) - 1;
}

// ─── Recusals / conflicts ───────────────────────────────────────────────────────

export async function recusedOfficerIdsForCaseTx(tx: Writer, tenantId: string, caseId: string): Promise<string[]> {
  const rows = await tx.select({ officerId: courtAllocationRecusal.officerId }).from(courtAllocationRecusal)
    .where(and(eq(courtAllocationRecusal.tenantId, tenantId), eq(courtAllocationRecusal.caseId, caseId)));
  return rows.map((r: { officerId: string }) => r.officerId);
}
export async function insertRecusal(tx: Writer, row: typeof courtAllocationRecusal.$inferInsert): Promise<void> {
  await tx.insert(courtAllocationRecusal).values(row).onConflictDoNothing({ target: courtAllocationRecusal.id });
}
export async function listRecusals(tenantId: string, caseId: string): Promise<RecusalRow[]> {
  return scopedRead((tx) => tx.select().from(courtAllocationRecusal)
    .where(and(eq(courtAllocationRecusal.tenantId, tenantId), eq(courtAllocationRecusal.caseId, caseId)))
    .orderBy(asc(courtAllocationRecusal.declaredAt)));
}

export async function activeConflictsForOfficersTx(tx: Writer, tenantId: string, officerIds: string[]): Promise<ConflictRuleRow[]> {
  if (officerIds.length === 0) return [];
  return tx.select().from(courtConflictRule).where(and(
    eq(courtConflictRule.tenantId, tenantId), eq(courtConflictRule.active, true), inArray(courtConflictRule.officerId, officerIds),
  )).orderBy(asc(courtConflictRule.id));
}
export async function getConflictTx(tx: Writer, tenantId: string, id: string): Promise<ConflictRuleRow | undefined> {
  const rows = await tx.select().from(courtConflictRule)
    .where(and(eq(courtConflictRule.tenantId, tenantId), eq(courtConflictRule.id, id))).limit(1);
  return rows[0];
}
export async function getConflict(tenantId: string, id: string): Promise<ConflictRuleRow | undefined> {
  return scopedRead((tx) => getConflictTx(tx, tenantId, id));
}
export async function insertConflict(tx: Writer, row: typeof courtConflictRule.$inferInsert): Promise<void> {
  await tx.insert(courtConflictRule).values(row).onConflictDoNothing({ target: courtConflictRule.id });
}
export async function listConflicts(
  tenantId: string, f: { officerId?: string | undefined; includeInactive?: boolean | undefined },
): Promise<ConflictRuleRow[]> {
  return scopedRead((tx) => tx.select().from(courtConflictRule).where(and(
    eq(courtConflictRule.tenantId, tenantId),
    f.includeInactive ? undefined : eq(courtConflictRule.active, true),
    f.officerId ? eq(courtConflictRule.officerId, f.officerId) : undefined,
  )).orderBy(asc(courtConflictRule.createdAt), asc(courtConflictRule.id)));
}
