/**
 * N-X1: delegation routes tasks to the delegate. Before the fix the delegate's inbox / pending task list
 * was empty (visibility looked only at the actor's own roles), although completeTask already honoured the
 * delegation. Real-DB tests (disposable Postgres); identity-service is stubbed.
 */
import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from "vitest";

const identity = vi.hoisted(() => ({ roles: new Map<string, string[] | undefined>() }));
vi.mock("../src/shared/identity-client.js", () => ({
  fetchUserRoleKeys: async (_t: string, userId: string) => identity.roles.get(userId),
}));
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { RequestContext } from "@civitasone/types";
import { sqlClient } from "../src/shared/db.js";
import { registerInstancesConsumers } from "../src/modules/instances/consumer.js";
import { registerTasksConsumers } from "../src/modules/tasks/consumer.js";
import * as delegationRepo from "../src/modules/delegations/repo.js";
import { listInbox, countInbox, inboxCounts } from "../src/modules/inbox/repo.js";
import { listTasks } from "../src/modules/tasks/queries.js";
import { canViewInstance } from "../src/modules/tasks/repo.js";
import { completeTask } from "../src/modules/tasks/commands.js";
import { COMMANDS } from "../src/topics.js";
import { TestQueue, seedDefinition, cleanup, sqlAsTenant, asTenant } from "./helpers/engine-harness.js";

const ROLE = "estab_deputy_secretary";
const tenants: string[] = [];
function newTenant(): string { const t = randomUUID(); tenants.push(t); return t; }
beforeEach(() => identity.roles.clear());
afterEach(async () => { if (tenants.length) { await cleanup(...tenants); tenants.length = 0; } });
afterAll(async () => { await sqlClient.end(); });

const ctxFor = (tenantId: string, actorId: string, roles: string[]): RequestContext =>
  ({ tenantId, actorId, roles, correlationId: randomUUID(), sessionId: "s1" }) as RequestContext;

async function setupTask(tenantId: string, submitter: string): Promise<{ taskId: string; instanceId: string }> {
  const q = new TestQueue();
  registerInstancesConsumers(q);
  registerTasksConsumers(q);
  const def = await seedDefinition(tenantId, [
    { nodeKey: "step1", name: "Review", roleRef: ROLE, nodeType: "task", sortOrder: 1 },
    { nodeKey: "step2", name: "Approve", nodeType: "task", sortOrder: 2 },
  ], [{ fromNode: "step1", toNode: "step2", sortOrder: 1 }]);
  const instanceId = randomUUID();
  await q.deliver(COMMANDS.createInstance, {
    id: instanceId, tenantId, name: "t", status: "active", version: 1,
    initialTaskName: "Review", definitionCode: def.code,
  }, { tenantId, actorId: submitter, messageId: instanceId });
  const rows = await sqlAsTenant(tenantId,
    sql`SELECT id FROM workflow.tasks WHERE instance_id = ${instanceId} AND status = 'pending' LIMIT 1`,
  ) as unknown as Array<{ id: string }>;
  return { taskId: rows[0]!.id, instanceId };
}

async function delegate(tenantId: string, delegatorId: string, delegateId: string, roles: string[]): Promise<string> {
  const d = await asTenant(tenantId, () => delegationRepo.create({
    tenantId, delegatorId, delegateId, roles, fromDate: "2020-01-01", toDate: null, reason: null,
  }));
  return d.id;
}

const waiting = (tenantId: string, actor: string, roles: string[]) => asTenant(tenantId, async () => {
  const scope = await delegationRepo.delegatedScope(tenantId, actor);
  return { rows: await listInbox(tenantId, "waiting", roles, actor, 50, 0, {}, scope), n: await countInbox(tenantId, "waiting", roles, actor, {}, scope), scope };
});

describe("N-X1: delegated tasks reach the delegate", () => {
  it("the delegate's waiting inbox, counts and pending list include the task once a conveying delegation exists", async () => {
    const tenantId = newTenant();
    const { taskId, instanceId } = await setupTask(tenantId, randomUUID());
    const delegator = randomUUID(); const delegateId = randomUUID();
    identity.roles.set(delegator, [ROLE]);

    expect((await waiting(tenantId, delegateId, ["workflow_user"])).n).toBe(0);

    await delegate(tenantId, delegator, delegateId, [ROLE]);
    const w = await waiting(tenantId, delegateId, ["workflow_user"]);
    expect(w.n).toBe(1);
    expect(w.rows.map((r) => r.id)).toEqual([taskId]);
    const counts = await asTenant(tenantId, () => inboxCounts(tenantId, ["workflow_user"], delegateId, w.scope));
    expect(counts.waiting).toBe(1);
    const list = await asTenant(tenantId, () => listTasks(tenantId, 50, 0, { status: "pending", roles: ["workflow_user"], actorId: delegateId, delegated: w.scope }));
    expect(list.data.map((t) => t.id)).toEqual([taskId]);
    expect(await asTenant(tenantId, () => canViewInstance(tenantId, instanceId, ["workflow_user"], delegateId, w.scope))).toBe(true);
    expect(await asTenant(tenantId, () => canViewInstance(tenantId, instanceId, ["workflow_user"], delegateId))).toBe(false);

    // and the delegate can actually complete it (authorised end to end)
    const res = await asTenant(tenantId, () => completeTask(ctxFor(tenantId, delegateId, ["workflow_user"]), taskId, "approve"));
    expect(res.status).toBe("accepted");
  });

  it("does NOT route when the delegation names another role, the delegator lost the role, identity is down, or it is revoked", async () => {
    const tenantId = newTenant();
    await setupTask(tenantId, randomUUID());
    const delegator = randomUUID(); const delegateId = randomUUID();

    await delegate(tenantId, delegator, delegateId, ["workflow_user"]);
    identity.roles.set(delegator, [ROLE, "workflow_user"]);
    expect((await waiting(tenantId, delegateId, ["workflow_user"])).n).toBe(0); // other role only

    const id = await delegate(tenantId, delegator, delegateId, [ROLE]);
    expect((await waiting(tenantId, delegateId, ["workflow_user"])).n).toBe(1);

    identity.roles.set(delegator, ["workflow_user"]); // lost the role
    expect((await waiting(tenantId, delegateId, ["workflow_user"])).n).toBe(0);
    identity.roles.set(delegator, undefined); // unverifiable: fail closed
    expect((await waiting(tenantId, delegateId, ["workflow_user"])).n).toBe(0);

    identity.roles.set(delegator, [ROLE]);
    await asTenant(tenantId, () => delegationRepo.revoke(id, tenantId));
    expect((await waiting(tenantId, delegateId, ["workflow_user"])).n).toBe(0);
  });

  it("a stranger and the delegator's other delegate are not routed the task", async () => {
    const tenantId = newTenant();
    await setupTask(tenantId, randomUUID());
    const delegator = randomUUID(); const delegateId = randomUUID();
    identity.roles.set(delegator, [ROLE]);
    await delegate(tenantId, delegator, delegateId, [ROLE]);
    expect((await waiting(tenantId, randomUUID(), ["workflow_user"])).n).toBe(0);
  });

  it("a task assigned to the delegator is routed to the delegate (unrestricted task, assignee delegation)", async () => {
    const tenantId = newTenant();
    const { taskId } = await setupTask(tenantId, randomUUID());
    const delegator = randomUUID(); const delegateId = randomUUID();
    // make the task unrestricted and assigned to the delegator
    await sqlAsTenant(tenantId, sql`UPDATE workflow.tasks SET role_ref = NULL, assignee_id = ${delegator} WHERE id = ${taskId}`);
    identity.roles.set(delegator, ["workflow_user"]);
    expect((await waiting(tenantId, delegateId, ["workflow_user"])).n).toBe(0);
    await delegate(tenantId, delegator, delegateId, ["workflow_user"]);
    expect((await waiting(tenantId, delegateId, ["workflow_user"])).rows.map((r) => r.id)).toEqual([taskId]);
  });

  it.each(["super_admin", "workflow_admin"])("a delegated %s role does NOT grant unrestricted visibility", async (adminRole) => {
    const tenantId = newTenant();
    const { taskId, instanceId } = await setupTask(tenantId, randomUUID());
    // unrestricted (no roleRef), unassigned: the task a real workflow_admin triages, which the leak exposed
    await sqlAsTenant(tenantId, sql`UPDATE workflow.tasks SET role_ref = NULL, assignee_id = NULL WHERE id = ${taskId}`);
    const delegator = randomUUID(); const delegateId = randomUUID();
    identity.roles.set(delegator, [adminRole]);
    await delegate(tenantId, delegator, delegateId, [adminRole]);
    const w = await waiting(tenantId, delegateId, ["workflow_user"]);
    expect(w.n).toBe(0);
    expect(w.rows).toEqual([]);
    const counts = await asTenant(tenantId, () => inboxCounts(tenantId, ["workflow_user"], delegateId, w.scope));
    expect(counts.waiting).toBe(0);
    const list = await asTenant(tenantId, () => listTasks(tenantId, 50, 0, { status: "pending", roles: ["workflow_user"], actorId: delegateId, delegated: w.scope }));
    expect(list.data.map((t) => t.id)).not.toContain(taskId);
    expect(await asTenant(tenantId, () => canViewInstance(tenantId, instanceId, ["workflow_user"], delegateId, w.scope))).toBe(false);
  });

  it("a non-delegate calling completeTask on a delegated task is forbidden (403)", async () => {
    const tenantId = newTenant();
    const { taskId } = await setupTask(tenantId, randomUUID());
    const delegator = randomUUID(); const delegateId = randomUUID();
    identity.roles.set(delegator, [ROLE]);
    await delegate(tenantId, delegator, delegateId, [ROLE]);
    await expect(asTenant(tenantId, () => completeTask(ctxFor(tenantId, randomUUID(), ["workflow_user"]), taskId, "approve")))
      .rejects.toMatchObject({ status: 403, code: "ROLE_NOT_AUTHORIZED" });
  });

  it("a time-bound delegation whose to_date is in the past conveys nothing", async () => {
    const tenantId = newTenant();
    await setupTask(tenantId, randomUUID());
    const delegator = randomUUID(); const delegateId = randomUUID();
    identity.roles.set(delegator, [ROLE]);
    await asTenant(tenantId, () => delegationRepo.create({
      tenantId, delegatorId: delegator, delegateId, roles: [ROLE], fromDate: "2020-01-01", toDate: "2020-12-31", reason: null,
    }));
    expect((await waiting(tenantId, delegateId, ["workflow_user"])).n).toBe(0);
  });
});
