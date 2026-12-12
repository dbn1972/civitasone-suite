import { eq, desc, and, or, isNull, isNotNull, lte, inArray, sql, exists } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { tasks, type TaskRow, type TaskInsert, type TaskView } from "./schema.js";
import { instances } from "../instances/schema.js";
import { definitionNodes } from "../definitions/schema.js";
import type { DelegatedScope } from "../delegations/schema.js";

export function toView(r: TaskRow): TaskView {
  return {
    id: r.id,
    tenantId: r.tenantId,
    instanceId: r.instanceId,
    name: r.name,
    status: r.status,
    roleRef: r.roleRef,
    nodeKey: r.nodeKey,
    refType: r.refType,
    refId: r.refId,
    decision: r.decision,
    assigneeId: r.assigneeId,
    isCall: r.isCall,
    // COMP-008 mytasks-cleanup — was already fetched (full-row select) but
    // dropped by this projection; see schema.ts's TaskView comment.
    dueAt: r.dueAt ? r.dueAt.toISOString() : null,
    // GAP-WORKFLOW-MY-TASKS-05 — surface the row's age so the inbox can show
    // an Age column and sort oldest-first. ISO string, same convention as dueAt.
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
    version: r.version,
  };
}

/**
 * GAP-WORKFLOW-MY-TASKS-02 — parent-instance display fields for a page of tasks
 * in ONE tenant-scoped (RLS) read: the instance name (subject) and its creator
 * (requester). Instances that cannot be read simply yield no entry.
 */
export async function instanceSummaries(
  tenantId: string,
  instanceIds: string[],
): Promise<Map<string, { name: string; requesterId: string }>> {
  const ids = [...new Set(instanceIds)];
  const out = new Map<string, { name: string; requesterId: string }>();
  if (ids.length === 0) return out;
  const rows = await scopedRead((tx) => tx
    .select({ id: instances.id, name: instances.name, createdBy: instances.createdBy })
    .from(instances)
    .where(and(eq(instances.tenantId, tenantId), inArray(instances.id, ids))));
  for (const r of rows) out.set(r.id, { name: r.name, requesterId: r.createdBy });
  return out;
}

/**
 * UAT T-EDGE TE-08: who decided a completed task, and when (for the 409 TASK_ALREADY_DECIDED
 * the losing checker of a parallel approval now gets). Tenant-scoped; null when not found.
 */
export async function findDecisionById(id: string, tenantId: string): Promise<{ completedBy: string | null; decision: string | null; updatedAt: Date | null } | null> {
  const rows = await scopedRead((tx) => tx.select({ tenantId: tasks.tenantId, completedBy: tasks.completedBy, decision: tasks.decision, updatedAt: tasks.updatedAt })
    .from(tasks).where(eq(tasks.id, id)).limit(1));
  const row = rows[0];
  if (!row || row.tenantId !== tenantId) return null;
  return { completedBy: row.completedBy ?? null, decision: row.decision ?? null, updatedAt: row.updatedAt ?? null };
}

export async function findById(id: string, tenantId: string): Promise<TaskView | null> {
  const rows = await scopedRead((tx) => tx.select().from(tasks).where(eq(tasks.id, id)).limit(1));
  const row = rows[0];
  if (!row || row.tenantId !== tenantId) return null;
  return toView(row);
}

/**
 * GAP-PROCUREMENT-APPROVALS-01: optional server-side `refType` narrowing shared
 * by every list/count below, so a module's queue (e.g. the four procurement
 * refTypes) is filtered in SQL BEFORE limit/offset instead of being cut out of a
 * tenant-wide first page client-side. Empty/undefined = no narrowing (the
 * behaviour every pre-existing caller relies on).
 */
function refTypePredicate(refTypes?: readonly string[]) {
  return refTypes && refTypes.length > 0 ? inArray(tasks.refType, [...refTypes]) : undefined;
}

/**
 * UAT R2 / F108 (security): who may SEE a task in a task list. A task with no
 * roleRef used to be "open to all", so every inbox in the tenant listed it: an
 * HR officer saw finance-chain tasks ("Finance Officer Approval") next to their
 * leave approvals, and the non-pending listing returned every task in the
 * tenant to any role-holder. Visibility is now:
 *   - super_admin: every task (break-glass, unchanged);
 *   - workflow_admin: tasks for roles it holds plus unrestricted (no roleRef)
 *     tasks, which it triages/assigns; on the non-pending listing every task;
 *   - everyone else: tasks targeted at a role they hold, plus an unrestricted
 *     task only once it is assigned to them.
 * Narrowing only; completion rules (commands.ts) are unchanged.
 */
export const TASK_ADMIN_ROLES: readonly string[] = ["super_admin", "workflow_admin"];

/** Base roles plus roles conveyed by a delegation, EXCLUDING admin roles (those are never delegable for visibility). */
function mergeDelegatedRoles(baseRoles: readonly string[], delegated?: DelegatedScope): readonly string[] {
  if (!delegated || !delegated.roles.length) return baseRoles;
  return [...new Set([...baseRoles, ...delegated.roles.filter((r) => !TASK_ADMIN_ROLES.includes(r))])];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function taskVisibilityPredicate(
  baseRoles: readonly string[],
  actorId: string | undefined,
  scope: "inbox" | "all",
  delegated?: DelegatedScope,
) {
  // N-X1: roles conveyed by an active delegation count as held, and a task assigned to a delegator is
  // the delegate's to see (the same two standings completeTask accepts).
  // Admin standing (unrestricted visibility) is the caller own base roles only: a delegated admin role
  // never widens visibility beyond the delegated scope (consistent with canViewInstance / completeTask).
  const roles = mergeDelegatedRoles(baseRoles, delegated);
  if (baseRoles.includes("super_admin")) return undefined;
  if (baseRoles.includes("workflow_admin")) {
    if (scope === "all") return undefined;
    return or(isNull(tasks.roleRef), inArray(tasks.roleRef, [...roles]));
  }
  // assignee_id is a uuid column: a non-uuid actor id (service/test tokens) can hold no assignment.
  const assigneeIds = actorId && UUID_RE.test(actorId) ? [actorId, ...(delegated?.delegatorIds ?? [])] : [];
  const unrestrictedMine = assigneeIds.length
    ? and(isNull(tasks.roleRef), inArray(tasks.assigneeId, assigneeIds))
    : undefined;
  if (roles.length === 0) return unrestrictedMine ?? sql`false`;
  return unrestrictedMine ? or(inArray(tasks.roleRef, [...roles]), unrestrictedMine) : inArray(tasks.roleRef, [...roles]);
}

/**
 * UAT #2445 review items 2 and 4: may this caller read an instance's tasks, detail,
 * history or timeline? super_admin / workflow_admin always; otherwise only a
 * participant: the instance's requester (created_by), or anyone holding the role of,
 * assigned to, or having completed one of its tasks. One indexed EXISTS read.
 * Instance-level on purpose: a participant sees the whole chain of their own
 * instance (the estab approvals panel reads every task of the instance to say where
 * a noting was forwarded, GAP-ESTAB-APPROVALS-05); a non-participant sees nothing.
 */
export async function canViewInstance(
  tenantId: string, instanceId: string, baseRoles: readonly string[], actorId: string | undefined,
  delegated?: DelegatedScope,
): Promise<boolean> {
  if (baseRoles.some((r) => TASK_ADMIN_ROLES.includes(r))) return true;
  const roles = mergeDelegatedRoles(baseRoles, delegated);
  const actor = actorId && UUID_RE.test(actorId) ? actorId : null;
  const rows = await scopedRead((tx) => {
    const taskParts = [
      ...(roles.length ? [inArray(tasks.roleRef, [...roles])] : []),
      ...(actor ? [inArray(tasks.assigneeId, [actor, ...(delegated?.delegatorIds ?? [])]), eq(tasks.completedBy, actor)] : []),
    ];
    const participates = taskParts.length
      ? exists(tx.select({ one: sql`1` }).from(tasks).where(and(eq(tasks.tenantId, tenantId), eq(tasks.instanceId, instances.id), or(...taskParts))))
      : sql`false`;
    return tx.select({ id: instances.id }).from(instances)
      .where(and(eq(instances.tenantId, tenantId), eq(instances.id, instanceId), or(...(actor ? [eq(instances.createdBy, actor)] : []), participates)))
      .limit(1);
  });
  return rows.length > 0;
}

/** UAT #2445 review item 5: the task row, locked for the rest of the transaction. */
export async function lockTaskTx(tx: Writer, id: string, tenantId: string): Promise<TaskRow | null> {
  const rows = await (tx as typeof db).select().from(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.tenantId, tenantId))).limit(1).for("update");
  return rows[0] ?? null;
}

export async function listByTenant(
  tenantId: string, limit: number, offset: number, refTypes?: readonly string[],
  viewer?: { roles: readonly string[]; actorId?: string },
): Promise<TaskView[]> {
  const refPredicate = refTypePredicate(refTypes);
  const visible = viewer ? taskVisibilityPredicate(viewer.roles, viewer.actorId, "all") : undefined;
  const rows = await scopedRead((tx) => tx.select().from(tasks)
    .where(and(eq(tasks.tenantId, tenantId), ...(refPredicate ? [refPredicate] : []), ...(visible ? [visible] : [])))
    .orderBy(desc(tasks.updatedAt))
    .limit(limit)
    .offset(offset));
  return rows.map(toView);
}

/**
 * GAP-APPROVALS-HOME-01 — exact total of a tenant's tasks (the whole, unpaged
 * set), so the unified approvals inbox can show "N of M" / a real Pending count
 * instead of only the length of the first page. Tenant-scoped via scopedRead
 * (RLS), mirrors listByTenant's WHERE.
 */
export async function countByTenant(
  tenantId: string, refTypes?: readonly string[],
  viewer?: { roles: readonly string[]; actorId?: string },
): Promise<number> {
  const refPredicate = refTypePredicate(refTypes);
  const visible = viewer ? taskVisibilityPredicate(viewer.roles, viewer.actorId, "all") : undefined;
  const rows = await scopedRead((tx) => tx.select({ n: sql<number>`count(*)::int` }).from(tasks)
    .where(and(eq(tasks.tenantId, tenantId), ...(refPredicate ? [refPredicate] : []), ...(visible ? [visible] : []))));
  return rows[0]?.n ?? 0;
}

/**
 * D1 (FE↔BE high ROI) — tasks scoped to one instance. Previously the frontend
 * had no server-side filter and fetched the ENTIRE tenant task list to filter
 * by instanceId client-side (see apps/web workflowData.ts getTasksForInstance).
 */
export async function listByInstance(
  tenantId: string,
  instanceId: string,
  limit: number,
  offset: number,
  refTypes?: readonly string[],
): Promise<TaskView[]> {
  const refPredicate = refTypePredicate(refTypes);
  const rows = await scopedRead((tx) => tx.select().from(tasks)
    .where(and(eq(tasks.tenantId, tenantId), eq(tasks.instanceId, instanceId), ...(refPredicate ? [refPredicate] : [])))
    .orderBy(desc(tasks.updatedAt))
    .limit(limit)
    .offset(offset));
  return rows.map(toView);
}

/** GAP-APPROVALS-HOME-01 — exact total of one instance's tasks (mirrors listByInstance's WHERE). */
export async function countByInstance(tenantId: string, instanceId: string, refTypes?: readonly string[]): Promise<number> {
  const refPredicate = refTypePredicate(refTypes);
  const rows = await scopedRead((tx) => tx.select({ n: sql<number>`count(*)::int` }).from(tasks)
    .where(and(eq(tasks.tenantId, tenantId), eq(tasks.instanceId, instanceId), ...(refPredicate ? [refPredicate] : []))));
  return rows[0]?.n ?? 0;
}

/**
 * GAP-HR-LEAVE-APPROVALS-04: which of `refIds` (of `refType`) have an OPEN
 * human task the given actor could act on right now -- same visibility rule as
 * listPendingForRoles (task with no roleRef is open to all, otherwise the
 * actor needs the roleRef; super_admin sees every task) plus the assignee
 * lock (an assigned task is only actionable by its assignee). Returns just the
 * ref ids, so hrms-service can authorise an id-based read of those records
 * without being handed the task rows themselves. Tenant-scoped, bounded.
 */
export async function openTaskRefIdsForActor(
  tenantId: string,
  refType: string,
  refIds: string[],
  actorId: string,
  roles: string[],
): Promise<string[]> {
  if (refIds.length === 0) return [];
  const isSuperAdmin = roles.includes("super_admin");
  const rolePredicate = isSuperAdmin
    ? undefined
    : roles.length > 0
      ? or(isNull(tasks.roleRef), inArray(tasks.roleRef, roles))
      : isNull(tasks.roleRef);
  const rows = await scopedRead((tx) => tx.selectDistinct({ refId: tasks.refId }).from(tasks)
    .where(and(
      eq(tasks.tenantId, tenantId),
      eq(tasks.status, "pending"),
      eq(tasks.isCall, false),
      eq(tasks.refType, refType),
      inArray(tasks.refId, refIds),
      or(isNull(tasks.assigneeId), eq(tasks.assigneeId, actorId)),
      ...(rolePredicate ? [rolePredicate] : []),
    ))
    .limit(refIds.length));
  return rows.map((r) => r.refId).filter((v): v is string => v != null);
}

export async function listPendingForRoles(
  tenantId: string,
  roles: string[],
  limit: number,
  offset: number,
  refTypes?: readonly string[],
  actorId?: string,
  delegated?: DelegatedScope,
): Promise<TaskView[]> {
  const refPredicate = refTypePredicate(refTypes);
  // L1 — filter by role in SQL (not in app code after a limit*3 fetch, which
  // silently dropped matching tasks beyond the window). UAT R2 / F108: see
  // taskVisibilityPredicate (an unrestricted task is no longer in every inbox).
  const rolePredicate = taskVisibilityPredicate(roles, actorId, "inbox", delegated);

  const rows = await scopedRead((tx) => tx.select().from(tasks)
    .where(and(
      eq(tasks.tenantId, tenantId),
      eq(tasks.status, "pending"),
      eq(tasks.isCall, false),
      ...(rolePredicate ? [rolePredicate] : []),
      ...(refPredicate ? [refPredicate] : []),
    ))
    .orderBy(desc(tasks.updatedAt))
    .limit(limit)
    .offset(offset));

  return rows.map(toView);
}

/**
 * GAP-APPROVALS-HOME-01 — exact total of a role-holder's pending inbox (the
 * same filter as listPendingForRoles, without the limit/offset window), so the
 * unified approvals page's Pending stat reflects every item an approver has,
 * not just the first page. Tenant-scoped via scopedRead (RLS).
 */
export async function countPendingForRoles(tenantId: string, roles: string[], refTypes?: readonly string[], actorId?: string, delegated?: DelegatedScope): Promise<number> {
  const refPredicate = refTypePredicate(refTypes);
  const rolePredicate = taskVisibilityPredicate(roles, actorId, "inbox", delegated);

  const rows = await scopedRead((tx) => tx.select({ n: sql<number>`count(*)::int` }).from(tasks)
    .where(and(
      eq(tasks.tenantId, tenantId),
      eq(tasks.status, "pending"),
      eq(tasks.isCall, false),
      ...(rolePredicate ? [rolePredicate] : []),
      ...(refPredicate ? [refPredicate] : []),
    )));
  return rows[0]?.n ?? 0;
}

export async function findByIdTx(tx: Writer, id: string, tenantId: string): Promise<TaskRow | null> {
  // H1 — tenant-scoped lookup: a cross-tenant id resolves to null so a child can
  // never resume a call task that belongs to a different tenant.
  const rows = await (tx as typeof db).select().from(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.tenantId, tenantId))).limit(1);
  return rows[0] ?? null;
}

/**
 * SoD: has this actor already completed any prior task on this instance?
 * Used to block a repeat actor from acting on a downstream step.
 */
export async function priorActorTasks(tx: Writer, instanceId: string, actorId: string): Promise<TaskRow[]> {
  // SC-1: bounded — a workflow instance will never have more than a handful of
  // completed steps for one actor; 50 is a safe upper bound for SoD checks.
  return (tx as typeof db).select().from(tasks)
    .where(and(
      eq(tasks.instanceId, instanceId),
      eq(tasks.status, "completed"),
      eq(tasks.completedBy, actorId),
    ))
    .limit(50);
}

/**
 * C2 — DURABLE SoD: prior tasks on this instance already completed by `actorId`,
 * read with FOR UPDATE so concurrent completion transactions serialize on the
 * same instance's completed rows. Run inside the consumer transaction (which
 * also holds the instance row lock) so the repeat-actor check sees committed
 * completions rather than racing past them.
 */
export async function priorActorTasksTx(tx: Writer, instanceId: string, actorId: string): Promise<TaskRow[]> {
  // SC-1: bounded at 50 — same limit as priorActorTasks.
  return (tx as typeof db).select().from(tasks)
    .where(and(
      eq(tasks.instanceId, instanceId),
      eq(tasks.status, "completed"),
      eq(tasks.completedBy, actorId),
    ))
    .limit(50)
    .for("update");
}

/**
 * P1-4 — remap pending tasks at `oldNode` to `newNode` during an in-flight
 * version migration, refreshing name/roleRef from the target node so the task
 * (and the edges resolved from it on completion) align with the new graph.
 * Returns the number of tasks remapped.
 */
export async function remapOpenTaskNode(
  tx: Writer,
  instanceId: string,
  oldNode: string,
  newNode: string,
  newName: string,
  newRoleRef: string | null,
  actorId: string,
): Promise<number> {
  const updated = await (tx as typeof db).update(tasks)
    // SECURITY C-2 — clear fire_at on remap: a timer task migrated onto a
    // different (possibly human / non-opted-in) node must NOT carry its old
    // deemed-approval fire time, or the sweeper could auto-approve it. The
    // dueTimers node-type re-check is the primary guard; clearing fire_at here
    // is defence-in-depth so the row no longer even matches the sweep filter.
    .set({ nodeKey: newNode, name: newName, roleRef: newRoleRef, fireAt: null, updatedBy: actorId, updatedAt: new Date() })
    .where(and(
      eq(tasks.instanceId, instanceId),
      eq(tasks.nodeKey, oldNode),
      eq(tasks.status, "pending"),
    ))
    .returning({ id: tasks.id });
  return updated.length;
}

/** Number of still-open (pending) tasks on an instance — used for join gating. */
export async function countOpenTasks(tx: Writer, instanceId: string): Promise<number> {
  const rows = await (tx as typeof db).select().from(tasks)
    .where(and(eq(tasks.instanceId, instanceId), eq(tasks.status, "pending")))
    .limit(500);
  return rows.length;
}

/** Open tasks for a specific node key (used to detect/avoid duplicate join tasks). */
export async function openTasksAtNode(tx: Writer, instanceId: string, nodeKey: string): Promise<TaskRow[]> {
  return (tx as typeof db).select().from(tasks)
    .where(and(
      eq(tasks.instanceId, instanceId),
      eq(tasks.nodeKey, nodeKey),
      eq(tasks.status, "pending"),
    ))
    .limit(100);
}

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function insert(tx: Writer, row: TaskInsert): Promise<void> {
  await tx.insert(tasks).values(row);
}

/**
 * DEF-35 — authority escalation: re-route a PENDING task to the office whose limit covers the amount.
 * A role/designation target sets role_ref and clears the assignee (any holder may claim); a user target
 * assigns that user. Optimistic-locked like every other task write; false when the task moved meanwhile.
 */
export async function escalateToScopeTx(
  tx: Writer,
  id: string,
  tenantId: string,
  to: { scopeType: "role" | "designation" | "user"; scopeRef: string },
  actorId: string,
): Promise<boolean> {
  const row = await findByIdTx(tx, id, tenantId);
  if (!row || row.status !== "pending") return false;
  const patch = to.scopeType === "user"
    ? { assigneeId: to.scopeRef }
    : { roleRef: to.scopeRef, assigneeId: null as string | null };
  const updated = await tx.update(tasks).set({
    ...patch, escalatedAt: new Date(), escalationCount: row.escalationCount + 1,
    updatedBy: actorId, updatedAt: new Date(), version: row.version + 1,
  }).where(and(eq(tasks.id, id), eq(tasks.status, "pending"), eq(tasks.version, row.version))).returning({ id: tasks.id });
  return updated.length > 0;
}

/** Reopen a prior task for return/rework. */
export async function reopen(tx: Writer, id: string, actorId: string): Promise<void> {
  await tx.update(tasks)
    .set({ status: "pending", decision: null, completedBy: null, updatedBy: actorId, updatedAt: new Date() })
    .where(eq(tasks.id, id));
}

export async function markCompleted(
  tx: Writer,
  id: string,
  tenantId: string,
  actorId: string,
  decision: string,
  sodOverride = false,
): Promise<TaskView | null> {
  const existingRow = await findByIdTx(tx, id, tenantId);
  if (!existingRow) return null;
  const existing = toView(existingRow);
  if (existing.status === "completed") return null;
  // H2 — optimistic lock. Guard the UPDATE with `status='pending'` and a
  // version predicate so a second completeTask message for the same task (or a
  // concurrent worker) cannot re-complete it. `returning()` lets us detect the
  // 0-rows-affected conflict and skip advancing the instance.
  const updated = await tx.update(tasks).set({
    status: "completed",
    decision,
    completedBy: actorId,
    sodOverride,
    updatedBy: actorId,
    updatedAt: new Date(),
    version: existing.version + 1,
  })
    .where(and(
      eq(tasks.id, id),
      eq(tasks.status, "pending"),
      eq(tasks.version, existing.version),
    ))
    .returning({ id: tasks.id });
  if (updated.length === 0) return null; // conflict: already completed elsewhere
  return { ...existing, status: "completed", decision, version: existing.version + 1 };
}

/**
 * P1-1 — claim an UNASSIGNED pending task for `actorId`. Guarded by
 * `assignee_id IS NULL` + `status='pending'` + the version predicate so two
 * concurrent claimers cannot both win; the loser gets 0 rows (null) and a 409.
 */
export async function claim(
  id: string,
  tenantId: string,
  actorId: string,
): Promise<TaskView | null> {
  const existing = await findById(id, tenantId);
  if (!existing) return null;
  const updated = await db.transaction(async (tx) => {
    return tx.update(tasks).set({
      assigneeId: actorId,
      updatedBy: actorId,
      updatedAt: new Date(),
      version: existing.version + 1,
    })
      .where(and(
        eq(tasks.id, id),
        eq(tasks.status, "pending"),
        isNull(tasks.assigneeId),
        eq(tasks.version, existing.version),
      ))
      .returning({ id: tasks.id });
  });
  if (updated.length === 0) return null;
  return { ...existing, assigneeId: actorId, version: existing.version + 1 };
}

/**
 * P1-1 / SECURITY M-1 — (re)assign a pending task to a specific user inside a
 * caller transaction, so the assignment and its transition_history audit row
 * commit atomically. Returns the prior assignee (for the audit) alongside the
 * updated view, or null on optimistic-lock conflict.
 */
export async function assignTx(
  tx: Writer,
  id: string,
  tenantId: string,
  assigneeId: string,
  actorId: string,
): Promise<{ view: TaskView; priorAssigneeId: string | null } | null> {
  const existingRow = await findByIdTx(tx, id, tenantId);
  if (!existingRow) return null;
  const existing = toView(existingRow);
  const updated = await (tx as typeof db).update(tasks).set({
    assigneeId,
    updatedBy: actorId,
    updatedAt: new Date(),
    version: existing.version + 1,
  })
    .where(and(
      eq(tasks.id, id),
      eq(tasks.status, "pending"),
      eq(tasks.version, existing.version),
    ))
    .returning({ id: tasks.id });
  if (updated.length === 0) return null;
  return {
    view: { ...existing, assigneeId, version: existing.version + 1 },
    priorAssigneeId: existing.assigneeId ?? null,
  };
}

/** P1-1 — (re)assign a pending task to a specific user (admin / reassignment). */
export async function assign(
  id: string,
  tenantId: string,
  assigneeId: string,
  actorId: string,
): Promise<TaskView | null> {
  const existing = await findById(id, tenantId);
  if (!existing) return null;
  const updated = await db.transaction(async (tx) => {
    return tx.update(tasks).set({
      assigneeId,
      updatedBy: actorId,
      updatedAt: new Date(),
      version: existing.version + 1,
    })
      .where(and(
        eq(tasks.id, id),
        eq(tasks.status, "pending"),
        eq(tasks.version, existing.version),
      ))
      .returning({ id: tasks.id });
  });
  if (updated.length === 0) return null;
  return { ...existing, assigneeId, version: existing.version + 1 };
}

/**
 * P1-2 — pending timer tasks whose fire_at has passed, for the deemed-approval
 * sweeper. Batched; the sweeper re-locks each before advancing.
 */
export async function dueTimers(now: Date, batch: number): Promise<TaskRow[]> {
  // SECURITY C-2 — re-verify the node type at fire time. A task only qualifies
  // for deemed-approval auto-completion if, AT FIRE TIME, its current
  // definition node is a `timer` that is EXPLICITLY opted in for deemed
  // approval (deemed_approval = true). We resolve the node through the
  // instance's bound definition (instance.definitionId) + the task's nodeKey,
  // so a stale fire_at on a task remapped onto a non-timer / non-opted-in node
  // is NOT auto-completed.
  const rows = await scopedRead((tx) => tx.select({ task: tasks }).from(tasks)
    .innerJoin(instances, eq(instances.id, tasks.instanceId))
    .innerJoin(
      definitionNodes,
      and(
        eq(definitionNodes.definitionId, instances.definitionId),
        eq(definitionNodes.nodeKey, tasks.nodeKey),
      ),
    )
    .where(and(
      eq(tasks.status, "pending"),
      isNotNull(tasks.fireAt),
      lte(tasks.fireAt, now),
      eq(definitionNodes.nodeType, "timer"),
      eq(definitionNodes.deemedApproval, true),
    ))
    .limit(batch));
  return rows.map((r) => r.task);
}
