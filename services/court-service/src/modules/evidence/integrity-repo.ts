import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import { scopedRead } from "../../shared/db.js";
import {
  evidence, evidenceCustodyEvent, evidenceVersion, evidenceObjection, evidenceLegalHold,
} from "./schema.js";
import type { Writer, EvidenceRow } from "./repo.js";
import type { CustodyEntry } from "./integrity-domain.js";

export type CustodyRow = typeof evidenceCustodyEvent.$inferSelect;
export type VersionRow = typeof evidenceVersion.$inferSelect;
export type ObjectionRow = typeof evidenceObjection.$inferSelect;
export type HoldRow = typeof evidenceLegalHold.$inferSelect;
type Tx = Writer & { select: Writer["select"] };

const toEntry = (r: CustodyRow): CustodyEntry => ({
  tenantId: r.tenantId, evidenceId: r.evidenceId, seq: r.seq, action: r.action as CustodyEntry["action"],
  actor: r.actor, fromHolder: r.fromHolder, toHolder: r.toHolder, note: r.note,
  occurredAt: r.occurredAt, prevHash: r.prevHash, entryHash: r.entryHash,
});
export { toEntry };

/** Row-lock the evidence item for the rest of the tx (serialises custody appends + mutations). */
export async function lockEvidence(tx: Tx, tenantId: string, id: string): Promise<EvidenceRow | undefined> {
  const rows = await (tx as any).select().from(evidence)
    .where(and(eq(evidence.tenantId, tenantId), eq(evidence.id, id))).limit(1).for("update");
  return rows[0];
}

export async function getChainHead(tx: Tx, tenantId: string, evidenceId: string): Promise<CustodyRow | undefined> {
  const rows = await tx.select().from(evidenceCustodyEvent)
    .where(and(eq(evidenceCustodyEvent.tenantId, tenantId), eq(evidenceCustodyEvent.evidenceId, evidenceId)))
    .orderBy(desc(evidenceCustodyEvent.seq)).limit(1);
  return rows[0];
}

export async function insertCustodyRow(tx: Tx, e: CustodyEntry): Promise<void> {
  await tx.insert(evidenceCustodyEvent).values({
    tenantId: e.tenantId, evidenceId: e.evidenceId, seq: e.seq, action: e.action, actor: e.actor,
    fromHolder: e.fromHolder, toHolder: e.toHolder, note: e.note, occurredAt: e.occurredAt,
    prevHash: e.prevHash, entryHash: e.entryHash,
  });
}

export async function listCustody(tenantId: string, evidenceId: string): Promise<CustodyRow[]> {
  return scopedRead((tx) => tx.select().from(evidenceCustodyEvent)
    .where(and(eq(evidenceCustodyEvent.tenantId, tenantId), eq(evidenceCustodyEvent.evidenceId, evidenceId)))
    .orderBy(asc(evidenceCustodyEvent.seq)));
}

// ── versions ──
export async function listVersionsTx(tx: Tx, tenantId: string, evidenceId: string): Promise<VersionRow[]> {
  return tx.select().from(evidenceVersion)
    .where(and(eq(evidenceVersion.tenantId, tenantId), eq(evidenceVersion.evidenceId, evidenceId)))
    .orderBy(asc(evidenceVersion.versionNo));
}
export async function listVersions(tenantId: string, evidenceId: string): Promise<VersionRow[]> {
  return scopedRead((tx) => listVersionsTx(tx, tenantId, evidenceId));
}
export async function insertVersion(tx: Tx, row: typeof evidenceVersion.$inferInsert): Promise<void> {
  await tx.insert(evidenceVersion).values(row).onConflictDoNothing();
}

// ── holds ──
/** Active holds that apply to an item: its own and any case-level hold. */
export async function listActiveHoldsTx(tx: Tx, tenantId: string, caseId: string, evidenceId: string): Promise<HoldRow[]> {
  return tx.select().from(evidenceLegalHold).where(and(
    eq(evidenceLegalHold.tenantId, tenantId), eq(evidenceLegalHold.caseId, caseId),
    eq(evidenceLegalHold.status, "active"),
    or(isNull(evidenceLegalHold.evidenceId), eq(evidenceLegalHold.evidenceId, evidenceId)),
  ));
}
export async function listActiveHolds(tenantId: string, caseId: string, evidenceId: string): Promise<HoldRow[]> {
  return scopedRead((tx) => listActiveHoldsTx(tx, tenantId, caseId, evidenceId));
}
export async function listHoldsForCase(tenantId: string, caseId: string): Promise<HoldRow[]> {
  return scopedRead((tx) => tx.select().from(evidenceLegalHold)
    .where(and(eq(evidenceLegalHold.tenantId, tenantId), eq(evidenceLegalHold.caseId, caseId)))
    .orderBy(desc(evidenceLegalHold.placedAt)));
}
export async function insertHold(tx: Tx, row: typeof evidenceLegalHold.$inferInsert): Promise<boolean> {
  const r = await tx.insert(evidenceLegalHold).values(row).onConflictDoNothing({ target: evidenceLegalHold.id }).returning({ id: evidenceLegalHold.id });
  return r.length > 0;
}
export async function getHoldTx(tx: Tx, tenantId: string, id: string): Promise<HoldRow | undefined> {
  const rows = await (tx as any).select().from(evidenceLegalHold)
    .where(and(eq(evidenceLegalHold.tenantId, tenantId), eq(evidenceLegalHold.id, id))).limit(1).for("update");
  return rows[0];
}
export async function getHold(tenantId: string, id: string): Promise<HoldRow | undefined> {
  const rows = await scopedRead<HoldRow[]>((tx) => tx.select().from(evidenceLegalHold)
    .where(and(eq(evidenceLegalHold.tenantId, tenantId), eq(evidenceLegalHold.id, id))).limit(1));
  return rows[0];
}

// ── objections ──
export async function insertObjection(tx: Tx, row: typeof evidenceObjection.$inferInsert): Promise<boolean> {
  const r = await tx.insert(evidenceObjection).values(row).onConflictDoNothing({ target: evidenceObjection.id }).returning({ id: evidenceObjection.id });
  return r.length > 0;
}
export async function getObjectionTx(tx: Tx, tenantId: string, id: string): Promise<ObjectionRow | undefined> {
  const rows = await (tx as any).select().from(evidenceObjection)
    .where(and(eq(evidenceObjection.tenantId, tenantId), eq(evidenceObjection.id, id))).limit(1).for("update");
  return rows[0];
}
export async function getObjection(tenantId: string, id: string): Promise<ObjectionRow | undefined> {
  const rows = await scopedRead<ObjectionRow[]>((tx) => tx.select().from(evidenceObjection)
    .where(and(eq(evidenceObjection.tenantId, tenantId), eq(evidenceObjection.id, id))).limit(1));
  return rows[0];
}
export async function listObjections(tenantId: string, evidenceId: string): Promise<ObjectionRow[]> {
  return scopedRead((tx) => tx.select().from(evidenceObjection)
    .where(and(eq(evidenceObjection.tenantId, tenantId), eq(evidenceObjection.evidenceId, evidenceId)))
    .orderBy(desc(evidenceObjection.createdAt)));
}

/**
 * Transaction-scoped advisory lock keyed on (tenant, case). Case-level hold placement and every
 * dispose take it, so a case-level hold (which locks no evidence row) and a dispose cannot
 * interleave: whichever commits second sees the other's effect (READ COMMITTED re-reads holds
 * after acquiring the lock).
 */
export async function lockCaseHolds(tx: Tx, tenantId: string, caseId: string): Promise<void> {
  await (tx as any).execute(sql`select pg_advisory_xact_lock(hashtextextended(${"court-evidence-hold:" + tenantId + ":" + caseId}, 0))`);
}
