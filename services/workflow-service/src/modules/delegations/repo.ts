import { and, eq, or, sql, desc, inArray } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { fetchUserRoleKeys } from "../../shared/identity-client.js";
import { todayIST } from "../../shared/dates.js";
import { delegations, NO_DELEGATION, type DelegatedScope, type DelegationRow, type DelegationView } from "./schema.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function withTx<T>(outer: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (outer) return fn(outer);
  return db.transaction(fn);
}

export function toView(r: DelegationRow): DelegationView {
  return {
    id: r.id,
    tenantId: r.tenantId,
    delegatorId: r.delegatorId,
    delegateId: r.delegateId,
    fromDate: r.fromDate,
    toDate: r.toDate ?? null,
    reason: r.reason ?? null,
    roles: r.roles ?? [],
    isActive: r.isActive,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
  };
}

export async function create(input: {
  tenantId: string;
  delegatorId: string;
  delegateId: string;
  fromDate: string;
  toDate: string | null;
  reason: string | null;
  roles: string[];
  id?: string;
}, outer?: Tx): Promise<DelegationView> {
  const rows = await withTx(outer, async (tx) => {
    return tx.insert(delegations).values({
      ...(input.id !== undefined ? { id: input.id } : {}),
      tenantId: input.tenantId,
      delegatorId: input.delegatorId,
      delegateId: input.delegateId,
      fromDate: input.fromDate,
      toDate: input.toDate,
      reason: input.reason,
      roles: input.roles,
      isActive: true,
    }).returning();
  });
  return toView(rows[0]!);
}

export type DelegationListFilter = {
  /** delegator = this user */
  delegatorId?: string;
  /** delegate = this user */
  delegateId?: string;
  /** when set, restrict to rows where this user is delegator OR delegate (plain-user scope) */
  involving?: string;
};

export async function listByTenant(
  tenantId: string, limit: number, offset: number, filter: DelegationListFilter = {},
): Promise<{ rows: DelegationView[]; total: number }> {
  const conds = [eq(delegations.tenantId, tenantId)];
  if (filter.delegatorId) conds.push(eq(delegations.delegatorId, filter.delegatorId));
  if (filter.delegateId) conds.push(eq(delegations.delegateId, filter.delegateId));
  if (filter.involving) {
    conds.push(or(eq(delegations.delegatorId, filter.involving), eq(delegations.delegateId, filter.involving))!);
  }
  const where = and(...conds);
  const rows = await scopedRead((tx) => tx.select().from(delegations)
    .where(where)
    .orderBy(desc(delegations.createdAt), desc(delegations.id))
    .limit(limit)
    .offset(offset));
  const totalRes = await scopedRead((tx) => tx.select({ n: sql<number>`count(*)::int` }).from(delegations)
    .where(where));
  return { rows: rows.map(toView), total: totalRes[0]?.n ?? 0 };
}

export async function findById(id: string, tenantId: string): Promise<DelegationView | null> {
  const rows = await scopedRead((tx) => tx.select().from(delegations)
    .where(and(eq(delegations.id, id), eq(delegations.tenantId, tenantId)))
    .limit(1));
  return rows[0] ? toView(rows[0]) : null;
}

/** Soft-delete: revoke a delegation (is_active = false). Returns the updated view or null. */
export async function revoke(id: string, tenantId: string, outer?: Tx): Promise<DelegationView | null> {
  const rows = await withTx(outer, async (tx) => {
    return tx.update(delegations)
      .set({ isActive: false })
      .where(and(eq(delegations.id, id), eq(delegations.tenantId, tenantId)))
      .returning();
  });
  return rows[0] ? toView(rows[0]) : null;
}

/**
 * L3 — active delegations naming `delegateId` as delegate, valid for `onDate`
 * (YYYY-MM-DD). An active delegation lets the delegate act on behalf of the
 * delegator's role. Date bounds are inclusive; a null to_date is open-ended.
 */
/**
 * UAT #2445 delta review item 3: which of `ids` are still active on `onDate`
 * (not revoked, within [from_date, to_date]), read inside the caller's transaction.
 */
export async function stillActiveIdsTx(
  tx: Pick<typeof db, "select">, tenantId: string, ids: readonly string[], onDate: string,
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx.select({ id: delegations.id }).from(delegations)
    .where(and(
      eq(delegations.tenantId, tenantId),
      inArray(delegations.id, [...ids]),
      eq(delegations.isActive, true),
      sql`${delegations.fromDate} <= ${onDate}`,
      sql`(${delegations.toDate} IS NULL OR ${delegations.toDate} >= ${onDate})`,
    ));
  return rows.map((r) => r.id);
}

export async function activeForDelegate(
  tenantId: string,
  delegateId: string,
  onDate: string,
): Promise<DelegationView[]> {
  const rows = await scopedRead((tx) => tx.select().from(delegations)
    .where(and(
      eq(delegations.tenantId, tenantId),
      eq(delegations.delegateId, delegateId),
      eq(delegations.isActive, true),
      sql`${delegations.fromDate} <= ${onDate}`,
      sql`(${delegations.toDate} IS NULL OR ${delegations.toDate} >= ${onDate})`,
    )));
  return rows.map(toView);
}

/**
 * True when at least one of the (already active, delegate-matched) delegations
 * explicitly conveys `roleRef`. The delegator's possession of that role was
 * validated when the delegation was created.
 */
export function delegationsCoverRole(delegations: readonly DelegationView[], roleRef: string): DelegationView[] {
  return delegations.filter((d) => d.roles.includes(roleRef));
}

/**
 * USE-TIME check: of the delegations that convey `roleRef`, keep only those whose
 * delegator STILL holds `roleRef` in identity-service right now (live data, not
 * the roles recorded at creation). One lookup per distinct delegator. Fails
 * closed: a delegator whose roles cannot be fetched satisfies nothing.
 */
export async function liveRoleDelegations(
  tenantId: string,
  delegations: readonly DelegationView[],
  roleRef: string,
): Promise<DelegationView[]> {
  const covering = delegationsCoverRole(delegations, roleRef);
  const holds = new Map<string, boolean>();
  for (const id of new Set(covering.map((d) => d.delegatorId))) {
    const keys = await fetchUserRoleKeys(tenantId, id);
    holds.set(id, keys !== undefined && keys.includes(roleRef));
  }
  return covering.filter((d) => holds.get(d.delegatorId) === true);
}

/**
 * N-X1: the delegate's view of what is delegated to them, so the inbox and task lists ROUTE delegated tasks
 * to them (before this the delegate's inbox was empty). Same trust rules as completeTask: only active
 * delegations in date, only roles the delegation lists, and only while the delegator still holds the role in
 * identity-service (fail closed: an unverifiable delegator conveys no role). One identity lookup per distinct
 * delegator, and none at all for the common case of no active delegation.
 */
export async function delegatedScope(
  tenantId: string, delegateId: string | undefined, onDate: string = todayIST(),
): Promise<DelegatedScope> {
  if (!delegateId || !/^[0-9a-f-]{36}$/i.test(delegateId)) return NO_DELEGATION;
  const active = await activeForDelegate(tenantId, delegateId, onDate);
  if (active.length === 0) return NO_DELEGATION;
  const byDelegator: Record<string, string[]> = {};
  for (const delegatorId of new Set(active.map((d) => d.delegatorId))) {
    const keys = await fetchUserRoleKeys(tenantId, delegatorId);
    const conveyed = [...new Set(active.filter((d) => d.delegatorId === delegatorId).flatMap((d) => d.roles))];
    byDelegator[delegatorId] = keys === undefined ? [] : conveyed.filter((r) => keys.includes(r));
  }
  return {
    roles: [...new Set(Object.values(byDelegator).flat())].sort(),
    delegatorIds: Object.keys(byDelegator).sort(),
    byDelegator,
  };
}

/** Active delegations created by (delegator = creator) `delegatorId`. */
export async function activeByDelegator(tenantId: string, delegatorId: string): Promise<DelegationView[]> {
  const rows = await scopedRead((tx) => tx.select().from(delegations)
    .where(and(eq(delegations.tenantId, tenantId), eq(delegations.delegatorId, delegatorId), eq(delegations.isActive, true))));
  return rows.map(toView);
}

/** Active legacy delegations (created before role scoping: empty roles) for the re-issue report. */
export async function listLegacy(
  tenantId: string, limit: number, offset: number, onDate: string = todayIST(),
): Promise<{ rows: DelegationView[]; total: number }> {
  // Still-running only: an expired legacy delegation (to_date before the IST
  // calendar date `onDate`) is not actionable, matching activeForDelegate.
  const where = and(
    eq(delegations.tenantId, tenantId), eq(delegations.isActive, true),
    sql`cardinality(${delegations.roles}) = 0`,
    sql`(${delegations.toDate} IS NULL OR ${delegations.toDate} >= ${onDate})`,
  );
  const rows = await scopedRead((tx) => tx.select().from(delegations).where(where)
    .orderBy(desc(delegations.createdAt)).limit(limit).offset(offset));
  const totalRes = await scopedRead((tx) => tx.select({ n: sql<number>`count(*)::int` }).from(delegations).where(where));
  return { rows: rows.map(toView), total: totalRes[0]?.n ?? 0 };
}
