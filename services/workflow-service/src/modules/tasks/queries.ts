import { cache } from "../../shared/infra.js";
import { TASK_RESOURCE } from "../../topics.js";
import * as repo from "./repo.js";
import type { DelegatedScope } from "../delegations/schema.js";

export async function getTask(id: string, tenantId: string) {
  return cache.getOrLoad(cache.makeKey(tenantId, TASK_RESOURCE, id), () => repo.findById(id, tenantId));
}

export async function listTasks(
  tenantId: string,
  limit: number,
  offset: number,
  opts?: { status?: string; roles?: string[]; actorId?: string; instanceId?: string; refType?: string; refTypes?: string[]; delegated?: DelegatedScope },
) {
  // GAP-PROCUREMENT-APPROVALS-01: normalised (deduped, sorted) refType set; it
  // narrows the SQL filter AND is part of the cache key, so a filtered list can
  // never be served for an unfiltered request (or vice versa). `refType` (a single type, the shape the HR leave
  // approvals caller uses, GAP-HR-LEAVE-APPROVALS-02) and `refTypes` (a set, GAP-PROCUREMENT-APPROVALS-01) are the
  // same filter; both are accepted and merged.
  const refTypes = [...new Set([...(opts?.refTypes ?? []), ...(opts?.refType ? [opts.refType] : [])].filter((r) => r.length > 0))].sort();
  const loader = async () => {
    // D1 (FE↔BE high ROI) — instanceId takes priority over the role-scoped
    // pending inbox: a caller viewing one instance's task list wants every
    // task on it, not just the ones targeted at their own roles.
    // GAP-HR-LEAVE-APPROVALS-02 / GAP-PROCUREMENT-APPROVALS-01 — the refType set narrows every branch in SQL
    // (and its total below), so a module inbox is never crowded out of the
    // first page by other modules' tasks.
    // UAT R2 / F108: a caller-scoped listing (roles supplied, as the route
    // always does) only returns tasks the caller may see, pending or not.
    const viewer = opts?.roles?.length ? { roles: opts.roles, ...(opts.actorId ? { actorId: opts.actorId } : {}) } : undefined;
    const rows = opts?.instanceId
      ? await repo.listByInstance(tenantId, opts.instanceId, limit, offset, refTypes)
      : opts?.status === "pending" && opts.roles?.length
        ? await repo.listPendingForRoles(tenantId, opts.roles, limit, offset, refTypes, opts.actorId, opts.delegated)
        : await repo.listByTenant(tenantId, limit, offset, refTypes, viewer);
    // GAP-APPROVALS-HOME-01 — the exact total of the WHOLE (unpaged) matching
    // set, computed with the same filter the page just used, so the unified
    // approvals inbox can show a real Pending count / "N of M" instead of only
    // the length of the first page (which silently capped an approver's inbox
    // at `limit`). Cheap COUNT(*) on the already-tenant-scoped, indexed filter.
    const total = opts?.instanceId
      ? await repo.countByInstance(tenantId, opts.instanceId, refTypes)
      : opts?.status === "pending" && opts.roles?.length
        ? await repo.countPendingForRoles(tenantId, opts.roles, refTypes, opts.actorId, opts.delegated)
        : await repo.countByTenant(tenantId, refTypes, viewer);
    const subjects = await repo.instanceSummaries(tenantId, rows.map((r) => r.instanceId));
    const enriched = rows.map((r) => {
      const s = subjects.get(r.instanceId);
      return s ? { ...r, instanceName: s.name, requesterId: s.requesterId } : r;
    });
    return {
      data: enriched,
      pagination: {
        hasMore: offset + rows.length < total,
        pageSize: limit,
        total,
        ...(rows.length ? { cursor: String(offset + rows.length) } : {}),
      },
    };
  };

  // The role-scoped pending inbox (status=pending without an instanceId) depends
  // on the caller's role set, so the role set is part of its cache key: without
  // it one role's cached page was served to a caller holding different roles
  // (showing tasks they may not act on, or hiding ones they can).
  // UAT R2 / F108: every caller-scoped listing (not just the pending inbox) and
  // the actor (an unrestricted task is visible to its assignee) key the cache.
  const roleScoped = !opts?.instanceId && (opts?.roles?.length ?? 0) > 0;
  const roleKey = roleScoped ? `${[...new Set(opts?.roles ?? [])].sort().join("+")}@${opts?.actorId ?? "-"}` : "-";
  // N-X1: what is delegated to the caller changes what the pending inbox returns, so it keys the cache too.
  const d = opts?.delegated;
  const delegKey = roleScoped && d && d.delegatorIds.length ? `+d:${d.delegatorIds.join(",")}:${d.roles.join(",")}` : "";
  const key = `list:${opts?.status ?? "all"}:${opts?.instanceId ?? "-"}:${refTypes.join("+") || "-"}:${roleKey}${delegKey}:${limit}:${offset}`;
  return cache.listOrLoad(tenantId, TASK_RESOURCE, key, loader);
}

/** GAP-HR-LEAVE-APPROVALS-04 — see repo.openTaskRefIdsForActor. Uncached: authorisation data. */
export async function openTaskRefIds(
  tenantId: string,
  refType: string,
  refIds: string[],
  actorId: string,
  roles: string[],
): Promise<string[]> {
  return repo.openTaskRefIdsForActor(tenantId, refType, refIds, actorId, roles);
}
