import { eq, and, lte, gte, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { contractContracts, contractAmendments, contractMilestones, contractPerformanceBonds, type ContractRow, type ContractInsert } from "./schema.js";
import { syncContract } from "../../shared/global-search.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function findContractById(id: string): Promise<ContractRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(contractContracts).where(eq(contractContracts.id, id)).limit(1));
  return rows[0] ?? null;
}

/**
 * GAP-CONTRACTS-NEW-05: look up a contract by its tenant-scoped contractNo, so
 * the create command can reject a duplicate number with a synchronous 409
 * BEFORE enqueuing. The DB's `UNIQUE (tenant_id, contract_no)` constraint
 * (migration 0001) remains the authoritative backstop for the race where two
 * creates slip past this read concurrently.
 */
export async function findContractByTenantAndNo(tenantId: string, contractNo: string): Promise<ContractRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(contractContracts)
    .where(and(eq(contractContracts.tenantId, tenantId), sql`lower(btrim(${contractContracts.contractNo})) = ${contractNumberKey(contractNo)}`))
    .limit(1));
  return rows[0] ?? null;
}

/** Normalised form of a contract number used for uniqueness (case- and surrounding-space-insensitive). */
export function contractNumberKey(contractNo: string): string {
  return contractNo.trim().toLowerCase();
}

/**
 * N-C6: atomically claim (tenant, contractNo) for `contractId` BEFORE the create is enqueued. Returns true when this
 * caller owns the number; false when another create (or an existing contract) holds it. A claim older than 10 minutes
 * with no contract row behind it is stale (its command was dropped) and is taken over.
 */
export async function reserveContractNumber(tenantId: string, contractNo: string, contractId: string): Promise<boolean> {
  const key = contractNumberKey(contractNo);
  const rows = await db.transaction(async (tx) => {
    const r = await tx.execute(sql`
      INSERT INTO contracts.contract_number_reservations AS r (tenant_id, number_key, contract_id)
      VALUES (${tenantId}, ${key}, ${contractId})
      ON CONFLICT (tenant_id, number_key) DO UPDATE
        SET contract_id = EXCLUDED.contract_id, reserved_at = now()
        WHERE r.reserved_at < now() - interval '10 minutes'
          AND NOT EXISTS (
            SELECT 1 FROM contracts.contract_contracts c
            WHERE c.tenant_id = r.tenant_id AND lower(btrim(c.contract_no)) = r.number_key)
      RETURNING r.contract_id`);
    return r as unknown as Array<{ contract_id: string }>;
  });
  return rows.length > 0;
}

export async function listContractsByTenant(tenantId: string, limit: number): Promise<ContractRow[]> {
  return scopedRead((tx) => tx.select().from(contractContracts)
    .where(eq(contractContracts.tenantId, tenantId))
    .orderBy(sql`${contractContracts.createdAt} desc`)
    .limit(limit));
}

export interface ContractExpirySummary {
  /** Every contract of the tenant (not just the listed page). */
  total: number;
  in30: number;
  in60: number;
  in90: number;
  /** Past expiry and not yet closed / terminated / cancelled. */
  expiredOpen: number;
}

/**
 * Whole-tenant expiry buckets, computed in SQL so the Contracts hub no longer
 * counts the rows of one default list page. Buckets are cumulative windows from
 * today in IST (in30 <= in60 <= in90) over ALL statuses, exactly the semantics
 * the hub previously computed client-side; `expiredOpen` excludes already
 * closed contracts.
 */
export async function expirySummaryByTenant(tenantId: string): Promise<ContractExpirySummary> {
  const today = sql`(now() at time zone 'Asia/Kolkata')::date`;
  const rows = await scopedRead((tx) => tx
    .select({
      total: sql<number>`count(*)::int`,
      in30: sql<number>`count(*) filter (where ${contractContracts.expiry} >= ${today} and ${contractContracts.expiry} <= ${today} + 30)::int`,
      in60: sql<number>`count(*) filter (where ${contractContracts.expiry} >= ${today} and ${contractContracts.expiry} <= ${today} + 60)::int`,
      in90: sql<number>`count(*) filter (where ${contractContracts.expiry} >= ${today} and ${contractContracts.expiry} <= ${today} + 90)::int`,
      expiredOpen: sql<number>`count(*) filter (where ${contractContracts.expiry} < ${today} and lower(${contractContracts.status}) not in ('closed', 'terminated', 'cancelled'))::int`,
    })
    .from(contractContracts)
    .where(eq(contractContracts.tenantId, tenantId)));
  const r = rows[0];
  return {
    total: Number(r?.total ?? 0),
    in30: Number(r?.in30 ?? 0),
    in60: Number(r?.in60 ?? 0),
    in90: Number(r?.in90 ?? 0),
    expiredOpen: Number(r?.expiredOpen ?? 0),
  };
}

/** Read model: active contracts in force. */
export async function listActiveByTenant(tenantId: string, limit: number): Promise<ContractRow[]> {
  return scopedRead((tx) => tx.select().from(contractContracts)
    .where(and(eq(contractContracts.tenantId, tenantId), eq(contractContracts.status, "active")))
    .orderBy(sql`${contractContracts.expiry} asc`)
    .limit(limit));
}

/** Read model: active contracts expiring on or before `before` (YYYY-MM-DD). */
export async function listExpiringByTenant(tenantId: string, before: string, limit: number): Promise<ContractRow[]> {
  return scopedRead((tx) => tx.select().from(contractContracts)
    .where(and(
      eq(contractContracts.tenantId, tenantId),
      eq(contractContracts.status, "active"),
      lte(contractContracts.expiry, before),
      gte(contractContracts.expiry, sql`current_date`),
    ))
    .orderBy(sql`${contractContracts.expiry} asc`)
    .limit(limit));
}

export async function findContractByIdTx(tx: Writer, id: string): Promise<ContractRow | null> {
  const rows = await (tx as typeof db).select().from(contractContracts).where(eq(contractContracts.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * F74: read the contract row under SELECT ... FOR UPDATE, so read-modify-write
 * handlers (amend: value_minor + delta, amendment_no = count + 1) serialise per
 * contract. Without it two concurrent amends both read the same value and the
 * second overwrites the first (lost update).
 *
 * B9-contract: every state-changing contract handler (approve, activate, close,
 * terminate, submit-approval, eOffice decision) reads through this too. Without
 * the lock two concurrent transitions both read the old status, both pass
 * assertTransitionAllowed and both apply (e.g. close + terminate on the same
 * active contract, or a duplicate approve double-applying).
 */
export async function findContractByIdForUpdateTx(tx: Writer, id: string): Promise<ContractRow | null> {
  const rows = await (tx as typeof db).select().from(contractContracts).where(eq(contractContracts.id, id)).limit(1).for("update");
  return rows[0] ?? null;
}

export async function insertContract(tx: Writer, row: ContractInsert): Promise<void> {
  await tx.insert(contractContracts).values(row);
  if (row.id) await syncContract(tx, row.id, row.tenantId);
}

export async function updateContract(tx: Writer, id: string, patch: Partial<ContractInsert>): Promise<void> {
  await tx.update(contractContracts).set({ ...patch, updatedAt: new Date() }).where(eq(contractContracts.id, id));
  await syncContract(tx, id);
}

export async function insertAmendment(tx: Writer, row: typeof contractAmendments.$inferInsert): Promise<void> {
  await tx.insert(contractAmendments).values(row);
}

export async function listAmendments(contractId: string, tenantId: string, limit = 100): Promise<Array<typeof contractAmendments.$inferSelect>> {
  return scopedRead((tx) => tx.select().from(contractAmendments)
    .where(and(eq(contractAmendments.contractId, contractId), eq(contractAmendments.tenantId, tenantId)))
    .orderBy(sql`${contractAmendments.amendmentNo} asc`)
    .limit(limit));
}

export type AmendmentRow = typeof contractAmendments.$inferSelect;

/** DEF-36: amendment under FOR UPDATE (approve / reject must not race). */
export async function findAmendmentForUpdateTx(tx: Writer, amendmentId: string, contractId: string, tenantId: string): Promise<AmendmentRow | null> {
  const rows = await (tx as typeof db).select().from(contractAmendments).where(and(
    eq(contractAmendments.id, amendmentId),
    eq(contractAmendments.contractId, contractId),
    eq(contractAmendments.tenantId, tenantId),
  )).limit(1).for("update");
  return rows[0] ?? null;
}

export async function findAmendmentById(amendmentId: string, contractId: string, tenantId: string): Promise<AmendmentRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(contractAmendments).where(and(
    eq(contractAmendments.id, amendmentId),
    eq(contractAmendments.contractId, contractId),
    eq(contractAmendments.tenantId, tenantId),
  )).limit(1));
  return rows[0] ?? null;
}

/** Deltas of the amendments that actually changed the contract (status approved), for the cumulative cap. */
export async function appliedAmendmentDeltas(contractId: string, tenantId: string): Promise<bigint[]> {
  const rows = await scopedRead((tx) => tx.select({ d: contractAmendments.valueDelta }).from(contractAmendments).where(and(
    eq(contractAmendments.contractId, contractId),
    eq(contractAmendments.tenantId, tenantId),
    eq(contractAmendments.status, "approved"),
  )));
  return rows.map((r) => r.d);
}

export async function appliedAmendmentDeltasTx(tx: Writer, contractId: string, tenantId: string): Promise<bigint[]> {
  const rows = await (tx as typeof db).select({ d: contractAmendments.valueDelta }).from(contractAmendments).where(and(
    eq(contractAmendments.contractId, contractId),
    eq(contractAmendments.tenantId, tenantId),
    eq(contractAmendments.status, "approved"),
  ));
  return rows.map((r) => r.d);
}

export async function hasPendingAmendment(contractId: string, tenantId: string): Promise<boolean> {
  const rows = await scopedRead((tx) => tx.select({ id: contractAmendments.id }).from(contractAmendments).where(and(
    eq(contractAmendments.contractId, contractId),
    eq(contractAmendments.tenantId, tenantId),
    eq(contractAmendments.status, "pending"),
  )).limit(1));
  return rows.length > 0;
}

export async function hasPendingAmendmentTx(tx: Writer, contractId: string, tenantId: string): Promise<boolean> {
  const rows = await (tx as typeof db).select({ id: contractAmendments.id }).from(contractAmendments).where(and(
    eq(contractAmendments.contractId, contractId),
    eq(contractAmendments.tenantId, tenantId),
    eq(contractAmendments.status, "pending"),
  )).limit(1);
  return rows.length > 0;
}

export async function updateAmendment(tx: Writer, amendmentId: string, patch: Partial<typeof contractAmendments.$inferInsert>): Promise<void> {
  await tx.update(contractAmendments).set(patch).where(eq(contractAmendments.id, amendmentId));
}

export async function countAmendments(tx: Writer, contractId: string): Promise<number> {
  const rows = await (tx as typeof db).select().from(contractAmendments).where(eq(contractAmendments.contractId, contractId)).limit(500);
  return rows.length;
}

export async function findMilestoneById(milestoneId: string, contractId: string, tenantId: string) {
  const rows = await scopedRead((tx) => tx.select().from(contractMilestones).where(and(
    eq(contractMilestones.id, milestoneId),
    eq(contractMilestones.contractId, contractId),
    eq(contractMilestones.tenantId, tenantId),
  )).limit(1));
  return rows[0] ?? null;
}

export async function findMilestoneByIdTx(tx: Writer, milestoneId: string, contractId: string, tenantId: string) {
  const rows = await (tx as typeof db).select().from(contractMilestones).where(and(
    eq(contractMilestones.id, milestoneId),
    eq(contractMilestones.contractId, contractId),
    eq(contractMilestones.tenantId, tenantId),
  )).limit(1);
  return rows[0] ?? null;
}

/** B9-contract: milestone row under FOR UPDATE, so a duplicate complete / mark-late cannot both apply. */
export async function findMilestoneByIdForUpdateTx(tx: Writer, milestoneId: string, contractId: string, tenantId: string) {
  const rows = await (tx as typeof db).select().from(contractMilestones).where(and(
    eq(contractMilestones.id, milestoneId),
    eq(contractMilestones.contractId, contractId),
    eq(contractMilestones.tenantId, tenantId),
  )).limit(1).for("update");
  return rows[0] ?? null;
}

export async function updateMilestone(tx: Writer, milestoneId: string, tenantId: string, patch: Record<string, unknown>): Promise<void> {
  await (tx as typeof db).update(contractMilestones)
    .set({ ...patch, updatedAt: new Date() } as any)
    .where(and(eq(contractMilestones.id, milestoneId), eq(contractMilestones.tenantId, tenantId)));
}

export async function insertBond(tx: Writer, row: typeof contractPerformanceBonds.$inferInsert): Promise<void> {
  await tx.insert(contractPerformanceBonds).values(row);
}

export async function findBondById(bondId: string, contractId: string, tenantId: string) {
  const rows = await scopedRead((tx) => tx.select().from(contractPerformanceBonds).where(and(
    eq(contractPerformanceBonds.id, bondId),
    eq(contractPerformanceBonds.contractId, contractId),
    eq(contractPerformanceBonds.tenantId, tenantId),
  )).limit(1));
  return rows[0] ?? null;
}

export async function findBondByIdTx(tx: Writer, bondId: string, tenantId: string) {
  const rows = await (tx as typeof db).select().from(contractPerformanceBonds).where(and(
    eq(contractPerformanceBonds.id, bondId),
    eq(contractPerformanceBonds.tenantId, tenantId),
  )).limit(1);
  return rows[0] ?? null;
}

/** B9-contract: bond row under FOR UPDATE, so concurrent release / claim / forfeit cannot both apply. */
export async function findBondByIdForUpdateTx(tx: Writer, bondId: string, tenantId: string) {
  const rows = await (tx as typeof db).select().from(contractPerformanceBonds).where(and(
    eq(contractPerformanceBonds.id, bondId),
    eq(contractPerformanceBonds.tenantId, tenantId),
  )).limit(1).for("update");
  return rows[0] ?? null;
}

export async function updateBond(tx: Writer, bondId: string, tenantId: string, patch: Record<string, unknown>): Promise<void> {
  await (tx as typeof db).update(contractPerformanceBonds)
    .set({ ...patch, updatedAt: new Date() } as any)
    .where(and(eq(contractPerformanceBonds.id, bondId), eq(contractPerformanceBonds.tenantId, tenantId)));
}

export async function listBonds(contractId: string, tenantId: string) {
  return scopedRead((tx) => tx.select().from(contractPerformanceBonds).where(and(
    eq(contractPerformanceBonds.contractId, contractId),
    eq(contractPerformanceBonds.tenantId, tenantId),
  )));
}
