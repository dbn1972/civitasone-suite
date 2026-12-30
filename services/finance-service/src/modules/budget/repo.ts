import { eq, and, or, sql, inArray, desc, isNull, isNotNull } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { outstandingSanctionsTx } from "./sanction-outstanding.js";
import { DomainError, headSearchPattern } from "./domain.js";
import {
  financeBudgets, financeSanctions, financeHeads, financeReappropriations, financeDemands, financeSchemes,
  type BudgetRow, type BudgetInsert, type SanctionRow, type SanctionInsert, type HeadRow,
  type ReappropriationRow, type ReappropriationInsert, type DemandRow, type SchemeRow,
} from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

// ── budget reads ──────────────────────────────────────────────────

export async function findBudget(headId: string, fy: string, tenantId: string): Promise<BudgetRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeBudgets)
    .where(and(eq(financeBudgets.tenantId, tenantId), eq(financeBudgets.headId, headId), eq(financeBudgets.fy, fy)))
    .limit(1));
  return rows[0] ?? null;
}

export async function findBudgetById(id: string): Promise<BudgetRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeBudgets).where(eq(financeBudgets.id, id)).limit(1));
  return rows[0] ?? null;
}

/** Tenant-scoped (transaction-local) budget read: runs inside the caller tx so
 * the app.tenant_id GUC set by that transaction lets RLS return the row. */
export async function findBudgetByIdTx(tx: Writer, id: string): Promise<BudgetRow | null> {
  const rows = await tx.select().from(financeBudgets).where(eq(financeBudgets.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * DOM-007: tx-scoped (headId, fy, tenantId) budget lookup — the variant
 * gl/consumer.ts's postJournal() must call, NOT findBudget(). findBudget()
 * opens its own db.transaction via scopedRead; calling that from inside
 * postJournal's already-open db.transaction would be a nested transaction
 * acquiring a second pool connection while the first is held (the same
 * defect class as TX-001 in the gap report). This runs directly against the
 * caller's tx instead, mirroring findBudgetByIdTx.
 */
export async function findBudgetTx(tx: Writer, headId: string, fy: string, tenantId: string): Promise<BudgetRow | null> {
  const rows = await tx.select().from(financeBudgets)
    .where(and(eq(financeBudgets.tenantId, tenantId), eq(financeBudgets.headId, headId), eq(financeBudgets.fy, fy)))
    .limit(1);
  return rows[0] ?? null;
}

// ── sanction reads ────────────────────────────────────────────────

export async function findSanctionById(id: string): Promise<SanctionRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeSanctions).where(eq(financeSanctions.id, id)).limit(1));
  return rows[0] ?? null;
}

/** R15: tenant-scoped sanction read — no row from another tenant can be returned. */
export async function findSanctionByIdAndTenant(id: string, tenantId: string): Promise<SanctionRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeSanctions)
    .where(and(eq(financeSanctions.id, id), eq(financeSanctions.tenantId, tenantId))).limit(1));
  return rows[0] ?? null;
}

/** UAT b24: tenant-scoped lookup by sanction number (UNIQUE (tenant_id, sanction_no)). */
export async function findSanctionByNo(tenantId: string, sanctionNo: string): Promise<SanctionRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeSanctions)
    .where(and(eq(financeSanctions.tenantId, tenantId), eq(financeSanctions.sanctionNo, sanctionNo))).limit(1));
  return rows[0] ?? null;
}

/** Sum of net_minor from bills against a sanction (cross-module via raw SQL aggregate). */
export async function sanctionUtilised(tx: Writer, sanctionId: string): Promise<bigint> {
  // Bills live in the payments schema — we access them via the shared db connection
  // but only query by opaque ID (no FK, no join across module schemas).
  // The payments consumer maintains utilisedMinor on the sanction row, so we read it directly.
  const rows = await (tx as typeof db).select().from(financeSanctions).where(eq(financeSanctions.id, sanctionId)).limit(1);
  return rows[0]?.utilisedMinor ?? 0n;
}

// ── budget writes (consumer only) ────────────────────────────────

export async function insertBudget(tx: Writer, row: BudgetInsert): Promise<void> {
  await tx.insert(financeBudgets).values(row);
}

export async function updateBudget(tx: Writer, id: string, patch: Partial<BudgetInsert>): Promise<void> {
  await tx.update(financeBudgets).set({ ...patch, updatedAt: new Date() }).where(eq(financeBudgets.id, id));
}

// ── sanction writes (consumer only) ──────────────────────────────

export async function insertSanction(tx: Writer, row: SanctionInsert): Promise<void> {
  await tx.insert(financeSanctions).values(row);
}

export async function updateSanction(tx: Writer, id: string, patch: Partial<SanctionInsert>): Promise<void> {
  await tx.update(financeSanctions).set({ ...patch, updatedAt: new Date() }).where(eq(financeSanctions.id, id));
}

/**
 * Race-safe direct approval: moves a still-pending sanction to approved ONLY when
 * no eOffice file is in flight. Returns false when the row is no longer eligible
 * (state changed, or a file was submitted meanwhile).
 */
export async function approveSanctionIfNoEfile(tx: Writer, id: string, tenantId: string, actorId: string): Promise<boolean> {
  const rows = await tx.update(financeSanctions)
    .set({ status: "approved", updatedBy: actorId, updatedAt: new Date(), approvedBy: actorId, approvedAt: new Date() })
    .where(and(
      eq(financeSanctions.id, id), eq(financeSanctions.tenantId, tenantId),
      inArray(financeSanctions.status, ["pending_approval", "draft"]),
      isNull(financeSanctions.efileSubmittedAt),
    )).returning({ id: financeSanctions.id });
  return rows.length > 0;
}

/**
 * Race-safe reject: moves a still-pending sanction to rejected (with the reason) ONLY while it is pending.
 * One guarded UPDATE, so an approval and a rejection racing on the same sanction cannot both win, and an
 * approved sanction is never changed by a later reject. Returns false when the row is no longer pending.
 */
export async function rejectSanctionIfPending(tx: Writer, id: string, tenantId: string, actorId: string, reason: string | null): Promise<boolean> {
  const rows = await tx.update(financeSanctions)
    .set({ status: "rejected", updatedBy: actorId, updatedAt: new Date(), rejectionReason: reason, efileSubmittedAt: null })
    .where(and(
      eq(financeSanctions.id, id), eq(financeSanctions.tenantId, tenantId),
      inArray(financeSanctions.status, ["pending_approval", "draft"]),
    )).returning({ id: financeSanctions.id });
  return rows.length > 0;
}

export async function findSanctionByIdTx(tx: Writer, id: string): Promise<SanctionRow | null> {
  const rows = await (tx as typeof db).select().from(financeSanctions).where(eq(financeSanctions.id, id)).limit(1);
  return rows[0] ?? null;
}

// ── re-appropriation request reads/writes (consumer only for writes) ─────────

export async function insertReappropriation(tx: Writer, row: ReappropriationInsert): Promise<void> {
  await tx.insert(financeReappropriations).values(row);
}

export async function updateReappropriation(tx: Writer, id: string, patch: Partial<ReappropriationInsert>): Promise<void> {
  await tx.update(financeReappropriations).set({ ...patch, updatedAt: new Date() }).where(eq(financeReappropriations.id, id));
}

export async function findReappropriationByIdTx(tx: Writer, id: string): Promise<ReappropriationRow | null> {
  const rows = await (tx as typeof db).select().from(financeReappropriations).where(eq(financeReappropriations.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function findReappropriationById(id: string): Promise<ReappropriationRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeReappropriations).where(eq(financeReappropriations.id, id)).limit(1));
  return rows[0] ?? null;
}

/**
 * GAP-FINANCE-CHART-OF-ACCOUNTS-NEW-04: optional `search` narrows heads by a
 * case-insensitive substring of code or name (LIKE wildcards in the user's
 * text are escaped by headSearchPattern), so a head beyond the first page of
 * a large chart can still be found.
 */
/** Ids of every head that has at least one child (a group account) in this tenant's chart. */
export async function listParentHeadIds(tenantId: string): Promise<Set<string>> {
  const rows = await scopedRead((tx) => tx.select({ parentId: financeHeads.parentId }).from(financeHeads)
    .where(and(eq(financeHeads.tenantId, tenantId), isNotNull(financeHeads.parentId))));
  return new Set(rows.map((r) => r.parentId).filter((v): v is string => typeof v === "string"));
}

export async function listHeads(tenantId: string, limit: number, search?: string): Promise<HeadRow[]> {
  const pattern = search ? headSearchPattern(search) : null;
  const where = pattern
    ? and(
        eq(financeHeads.tenantId, tenantId),
        or(sql`${financeHeads.code} ILIKE ${pattern} ESCAPE '\\'`, sql`${financeHeads.name} ILIKE ${pattern} ESCAPE '\\'`),
      )
    : eq(financeHeads.tenantId, tenantId);
  return scopedRead((tx) => tx.select().from(financeHeads).where(where).limit(limit));
}

/**
 * GAP-FINANCE-JOURNAL-ENTRY-04: which of these account references (head code or
 * head id) are control accounts. Used to bar manual journals from posting to a
 * sub-ledger-controlled head. findControlAccountRefs opens its own tenant-scoped
 * read; findControlAccountRefsTx reads through the caller's open transaction.
 */
function controlRefsWhere(tenantId: string, unique: string[]) {
  return and(
    eq(financeHeads.tenantId, tenantId),
    eq(financeHeads.isControl, true),
    or(inArray(financeHeads.code, unique), sql`${financeHeads.id}::text IN (${sql.join(unique.map((u) => sql`${u}`), sql`, `)})`),
  );
}

function matchedRefs(rows: Array<{ id: string; code: string }>, unique: string[]): string[] {
  const hit = new Set<string>();
  for (const r of rows) {
    if (unique.includes(r.code)) hit.add(r.code);
    if (unique.includes(r.id)) hit.add(r.id);
  }
  return [...hit];
}

export async function findControlAccountRefs(tenantId: string, refs: string[]): Promise<string[]> {
  const unique = [...new Set(refs)];
  if (unique.length === 0) return [];
  const rows = await scopedRead((t) => t.select({ id: financeHeads.id, code: financeHeads.code }).from(financeHeads).where(controlRefsWhere(tenantId, unique)));
  return matchedRefs(rows, unique);
}

export async function findControlAccountRefsTx(tx: Writer, tenantId: string, refs: string[]): Promise<string[]> {
  const unique = [...new Set(refs)];
  if (unique.length === 0) return [];
  const rows = await (tx as typeof db).select({ id: financeHeads.id, code: financeHeads.code }).from(financeHeads).where(controlRefsWhere(tenantId, unique));
  return matchedRefs(rows, unique);
}

export async function listSanctionsByTenant(tenantId: string, limit: number, offset = 0): Promise<SanctionRow[]> {
  return scopedRead((tx) => tx.select().from(financeSanctions)
    .where(eq(financeSanctions.tenantId, tenantId))
    .limit(limit)
    .offset(offset));
}

/**
 * GAP2-FINANCE-SANCTIONS-TOTALS-04: tenant-wide sanction counts grouped by raw
 * status, plus the SUM of amount_minor per status, computed in the database.
 * The register's "Sanctioned Value (approved)" money total and the status
 * counts are therefore over ALL sanctions, never a capped page. The caller
 * maps raw status -> the web approved|pending|rejected bucket.
 */
export async function getSanctionStatusAggregates(tenantId: string): Promise<Array<{ status: string; n: number; sumMinor: bigint }>> {
  return scopedRead((tx) => tx
    .select({
      status: financeSanctions.status,
      n: sql<number>`count(*)::int`,
      sumMinor: sql<bigint>`coalesce(sum(${financeSanctions.amountMinor}), 0)`.mapWith(BigInt),
    })
    .from(financeSanctions)
    .where(eq(financeSanctions.tenantId, tenantId))
    .groupBy(financeSanctions.status));
}

export async function listBudgetsByTenant(tenantId: string, limit: number, offset = 0, fy?: string): Promise<BudgetRow[]> {
  return scopedRead((tx) => tx.select().from(financeBudgets)
    .where(fy ? and(eq(financeBudgets.tenantId, tenantId), eq(financeBudgets.fy, fy)) : eq(financeBudgets.tenantId, tenantId))
    .limit(limit)
    .offset(offset));
}

export async function listDemandsByTenant(tenantId: string, limit: number, offset = 0): Promise<DemandRow[]> {
  return scopedRead((tx) => tx.select().from(financeDemands)
    .where(eq(financeDemands.tenantId, tenantId))
    .orderBy(desc(financeDemands.createdAt))
    .limit(limit)
    .offset(offset));
}

export async function listSchemesByTenant(tenantId: string, limit: number, offset = 0): Promise<SchemeRow[]> {
  return scopedRead((tx) => tx.select().from(financeSchemes)
    .where(eq(financeSchemes.tenantId, tenantId))
    .orderBy(desc(financeSchemes.createdAt))
    .limit(limit)
    .offset(offset));
}

export async function findSchemeByIdAndTenant(id: string, tenantId: string): Promise<SchemeRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeSchemes)
    .where(and(eq(financeSchemes.id, id), eq(financeSchemes.tenantId, tenantId))).limit(1));
  return rows[0] ?? null;
}

export async function findHeadById(id: string): Promise<HeadRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeHeads).where(eq(financeHeads.id, id)).limit(1));
  return rows[0] ?? null;
}

export async function findHeadsByIds(ids: string[]): Promise<HeadRow[]> {
  if (ids.length === 0) return [];
  return scopedRead((tx) =>
    tx.select().from(financeHeads).where(inArray(financeHeads.id, ids))
  );
}

/**
 * GAP-FINANCE-BUDGET-ALLOCATION-01 / MONITORING-02: resolve head ids to their
 * human code + name for list read-models (allocations, monitoring lines),
 * scoped to the caller's tenant. budget_allocation.head_id carries no FK, so a
 * head that no longer resolves is simply absent from the map -- callers render
 * it as unknown rather than guessing a label.
 */
export async function findHeadLabels(
  tenantId: string,
  ids: readonly string[],
): Promise<Map<string, { code: string; name: string }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await scopedRead((tx) =>
    tx.select({ id: financeHeads.id, code: financeHeads.code, name: financeHeads.name })
      .from(financeHeads)
      .where(and(eq(financeHeads.tenantId, tenantId), inArray(financeHeads.id, unique)))
  );
  return new Map(rows.map((r) => [r.id, { code: r.code, name: r.name }]));
}

/**
 * UAT ux-docs: account code -> head name for a printed voucher (journal lines carry
 * codes only). Tenant-scoped; a code that is not in the chart is absent from the map.
 */
export async function findHeadNamesByCodes(tenantId: string, codes: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(codes)].filter((c) => c.length > 0);
  if (unique.length === 0) return new Map();
  const rows = await scopedRead((tx) =>
    tx.select({ code: financeHeads.code, name: financeHeads.name })
      .from(financeHeads)
      .where(and(eq(financeHeads.tenantId, tenantId), inArray(financeHeads.code, unique)))
  );
  return new Map(rows.map((r) => [r.code, r.name]));
}

export async function findHeadByIdTx(tx: Writer, id: string): Promise<HeadRow | null> {
  const rows = await (tx as typeof db).select().from(financeHeads).where(eq(financeHeads.id, id)).limit(1);
  return rows[0] ?? null;
}

/** Resolve a head by its account code within the current tx (for GL posting). */
export async function findHeadByCodeTx(tx: Writer, tenantId: string, code: string): Promise<HeadRow | null> {
  const rows = await (tx as typeof db).select().from(financeHeads)
    .where(and(eq(financeHeads.tenantId, tenantId), eq(financeHeads.code, code)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * DOM-010: does this head have any children in the chart-of-accounts
 * hierarchy? A head with at least one other head pointing at it via
 * parentId is a group/summary ("parent") account — posting to it directly
 * would corrupt roll-up totals for its children. Tx-scoped (mirrors
 * findBudgetTx/findHeadByIdTx above) so gl/consumer.ts's postJournal can
 * call this from inside its own already-open transaction.
 */
export async function hasChildHeadsTx(tx: Writer, headId: string): Promise<boolean> {
  const rows = await (tx as typeof db).select({ id: financeHeads.id }).from(financeHeads)
    .where(eq(financeHeads.parentId, headId))
    .limit(1);
  return rows.length > 0;
}

export async function updateHead(tx: Writer, id: string, patch: Partial<HeadRow>): Promise<void> {
  await tx.update(financeHeads).set({ ...patch, updatedAt: new Date() }).where(eq(financeHeads.id, id));
}

/** Executor that can run raw SQL (drizzle db or tx). */
type Exec = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * Atomic, race-safe sanction utilisation. Increments utilised_minor by net only
 * if balance remains (amount_minor - utilised_minor >= net). Returns true on
 * success, false when the sanction is exhausted (caller must reject the bill).
 * Avoids the read-then-set lost-update bug.
 */
export async function incrementSanctionUtilisedGuarded(tx: Exec, id: string, netMinor: bigint, updatedBy: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    UPDATE budget.finance_sanctions
       SET utilised_minor = utilised_minor + ${netMinor}, updated_by = ${updatedBy}, updated_at = now()
     WHERE id = ${id}
       AND amount_minor - utilised_minor >= ${netMinor}
    RETURNING id
  `);
  return (rows as unknown as unknown[]).length > 0;
}

/** Release a sanction's utilisation (bill rejected before it was passed): utilised_minor -= net, floored at 0. */
export async function releaseSanctionUtilisedGuarded(tx: Exec, id: string, netMinor: bigint, updatedBy: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    UPDATE budget.finance_sanctions
       SET utilised_minor = GREATEST(utilised_minor - ${netMinor}, 0), updated_by = ${updatedBy}, updated_at = now()
     WHERE id = ${id}
    RETURNING id
  `);
  return (rows as unknown as unknown[]).length > 0;
}

/**
 * DOM-007: atomic, race-safe budget utilisation for GL posting. Mirrors
 * incrementSanctionUtilisedGuarded exactly (same guarded-UPDATE shape) but
 * targets budget.finance_budgets — increments utilised_minor by requested
 * only if headroom remains (re_minor - utilised_minor >= requested). Returns
 * true on success, false if a concurrent posting against the same head
 * consumed the headroom between the caller's assertBudgetNotExceeded() read
 * and this write (closes the same TOCTOU window lockAllocationByIdTx/
 * incrementSanctionUtilisedGuarded close for allocations/sanctions).
 */
export async function incrementBudgetUtilisedGuarded(tx: Exec, id: string, requestedMinor: bigint, updatedBy: string): Promise<boolean> {
  const rows = await tx.execute(sql`
    UPDATE budget.finance_budgets
       SET utilised_minor = utilised_minor + ${requestedMinor}, updated_by = ${updatedBy}, updated_at = now()
     WHERE id = ${id}
       AND re_minor - utilised_minor >= ${requestedMinor}
    RETURNING id
  `);
  return (rows as unknown as unknown[]).length > 0;
}

/**
 * DOM-007: unconditional budget utilisation for an explicitly authorized
 * over-budget post (the audited override path — see gl/consumer.ts). Unlike
 * incrementBudgetUtilisedGuarded this always applies, since the caller has
 * already verified the override is authorized (role-gated at the HTTP layer,
 * see gl/routes.ts BUDGET_OVERRIDE_ROLES) and is about to emit an audit event
 * recording the overdraw. utilised_minor may exceed re_minor afterwards —
 * that is the intended, visible effect of an override.
 */
export async function incrementBudgetUtilisedForced(tx: Exec, id: string, requestedMinor: bigint, updatedBy: string): Promise<void> {
  await tx.execute(sql`
    UPDATE budget.finance_budgets
       SET utilised_minor = utilised_minor + ${requestedMinor}, updated_by = ${updatedBy}, updated_at = now()
     WHERE id = ${id}
  `);
}

/**
 * R4 — zero-sum re-appropriation (GFR Rule 10). Atomically debits the source
 * budget's re_minor and credits the target budget's re_minor by the same
 * amount, conserving total appropriation. The source debit is guarded: it only
 * applies if the source still has enough savings (re_minor - utilised_minor >=
 * amount), so concurrent transfers cannot overdraw. Returns false (no change)
 * when the source has insufficient savings; throws when the target head does
 * not exist (rolls back the debit since both run in the caller's transaction).
 * Must be called inside a db.transaction so the two legs commit together.
 */
export async function transferBudgetReMinorGuarded(
  tx: Exec,
  fromId: string,
  toId: string,
  amountMinor: bigint,
  tenantId: string,
  updatedBy: string,
): Promise<boolean> {
  // #2464 review (TE-02): leave room for the approved sanctions still outstanding on the source head.
  const src = (await tx.execute(sql`
    SELECT head_id::text AS head_id, fy FROM budget.finance_budgets WHERE id = ${fromId} AND tenant_id = ${tenantId} FOR UPDATE
  `)) as unknown as Array<{ head_id: string; fy: string }>;
  if (!src[0]) return false;
  const sanctioned = await outstandingSanctionsTx(tx, tenantId, src[0].head_id, src[0].fy);
  const debited = await tx.execute(sql`
    UPDATE budget.finance_budgets
       SET re_minor = re_minor - ${amountMinor}, updated_by = ${updatedBy}, updated_at = now()
     WHERE id = ${fromId} AND tenant_id = ${tenantId}
       AND re_minor - utilised_minor - ${sanctioned} >= ${amountMinor}
    RETURNING id
  `);
  if ((debited as unknown as unknown[]).length === 0) return false; // insufficient savings / unknown source

  const credited = await tx.execute(sql`
    UPDATE budget.finance_budgets
       SET re_minor = re_minor + ${amountMinor}, updated_by = ${updatedBy}, updated_at = now()
     WHERE id = ${toId} AND tenant_id = ${tenantId}
    RETURNING id
  `);
  if ((credited as unknown as unknown[]).length === 0) {
    throw new DomainError("TARGET_NOT_FOUND", `re-appropriation target budget ${toId} not found for tenant`);
  }
  return true;
}

/** Insert a new budget head (finance account). Called directly from route in a transaction. */
export async function insertHead(tx: Writer, row: import('./schema.js').HeadInsert): Promise<void> {
  await tx.insert(financeHeads).values(row);
}

/** Tenant-scoped single-head read. */
export async function findHeadByIdAndTenant(id: string, tenantId: string): Promise<HeadRow | null> {
  const rows = await scopedRead((tx) => tx.select().from(financeHeads)
    .where(and(eq(financeHeads.id, id), eq(financeHeads.tenantId, tenantId))).limit(1));
  return rows[0] ?? null;
}

/**
 * D-F1: a budget row is "derived" (adoptable) while it is still exactly what the allocation wrote: BE = RE = the current
 * allocation for the head and FY, and nothing has drawn on it (utilised 0). The formal BE create (POST /v1/finance/budgets)
 * may then replace it; a revised, hand-seeded or utilised row keeps the BUDGET_EXISTS refusal.
 */
export async function isAdoptableBudget(tenantId: string, headId: string, fy: string): Promise<string | null> {
  const rows = await scopedRead((tx) => tx.execute(sql`
    SELECT b.id::text AS id FROM budget.finance_budgets b
     WHERE b.tenant_id = ${tenantId}::uuid AND b.head_id = ${headId}::uuid AND b.fy = ${fy}
       AND b.utilised_minor = 0 AND b.be_minor = b.re_minor
       AND EXISTS (SELECT 1 FROM budget.finance_budget_allocation a
                    WHERE a.tenant_id = b.tenant_id AND a.head_id = b.head_id AND a.fy = b.fy AND a.allocated_minor = b.be_minor)
  `));
  return ((rows as unknown as Array<{ id: string }>)[0])?.id ?? null;
}

/** In the caller transaction: replace a derived (see isAdoptableBudget) row with the formal BE/RE. Returns the budget row id, or null when not adoptable. */
export async function adoptDerivedBudgetTx(
  tx: Exec, p: { tenantId: string; headId: string; fy: string; beMinor: bigint; actorId: string },
): Promise<string | null> {
  const rows = await tx.execute(sql`
    UPDATE budget.finance_budgets b
       SET be_minor = ${p.beMinor}, re_minor = ${p.beMinor}, updated_by = ${p.actorId}::uuid, updated_at = now(), version = b.version + 1
     WHERE b.tenant_id = ${p.tenantId}::uuid AND b.head_id = ${p.headId}::uuid AND b.fy = ${p.fy}
       AND b.utilised_minor = 0 AND b.be_minor = b.re_minor
       AND EXISTS (SELECT 1 FROM budget.finance_budget_allocation a
                    WHERE a.tenant_id = b.tenant_id AND a.head_id = b.head_id AND a.fy = b.fy AND a.allocated_minor = b.be_minor)
    RETURNING b.id::text AS id
  `);
  return ((rows as unknown as Array<{ id: string }>)[0])?.id ?? null;
}
