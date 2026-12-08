/**
 * DEF-31 + DEF-35 (real Postgres, NOBYPASSRLS app role).
 *
 * DEF-31 — rejecting a `payroll_run` / `asset_disposal` inbox task closed the instance "rejected" but dispatched
 *   no command, leaving the run / pending disposal approvable. Now it dispatches payroll.run.reject /
 *   asset.dispose.reject (handled by payroll-service / asset-service).
 * DEF-35 — the task engine never consulted the CAP-025 authority matrix. An APPROVE by a human over their limit is
 *   now escalated to the covering office (or refused when none covers it); the task stays pending, nothing
 *   dispatches, and an authority-escalated event is emitted.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { sqlClient } from "../src/shared/db.js";
import { registerProvisioningConsumers } from "../src/modules/provisioning/consumer.js";
import { registerInstancesConsumers } from "../src/modules/instances/consumer.js";
import { registerTasksConsumers } from "../src/modules/tasks/consumer.js";
import { COMMANDS, CONSUMED_EVENTS, DISPATCH, EVENTS } from "../src/topics.js";
import { TestQueue, cleanup, getInstance, tasksFor, historyActions, sqlAsTenant } from "./helpers/engine-harness.js";

const tenants: string[] = [];
const newTenant = (): string => { const t = randomUUID(); tenants.push(t); return t; };

let q: TestQueue;
beforeAll(() => {
  q = new TestQueue();
  registerProvisioningConsumers(q);
  registerInstancesConsumers(q);
  registerTasksConsumers(q);
});
afterEach(async () => {
  for (const t of tenants) await sqlAsTenant(t, sql`DELETE FROM workflow.authority_limits WHERE tenant_id = ${t}`).catch(() => undefined);
  if (tenants.length) { await cleanup(...tenants); tenants.length = 0; }
});
afterAll(async () => { await sqlClient.end(); });

async function provision(tenantId: string): Promise<void> {
  await q.deliver(CONSUMED_EVENTS.tenantCreated, { tenantId }, { tenantId, actorId: randomUUID() });
}

async function raise(tenantId: string, refType: string, refId: string, context: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  await q.deliver(COMMANDS.createInstance, {
    id, tenantId, name: `${refType} — test`, status: "active", version: 1, initialTaskName: "Approval", refType, refId, context,
  }, { tenantId, actorId: randomUUID(), messageId: id });
  return id;
}

async function outbox(tenantId: string, topic: string): Promise<Array<Record<string, unknown>>> {
  const rows = await sqlAsTenant<{ payload: unknown }>(tenantId,
    sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${tenantId} AND topic = ${topic}`);
  return rows.map((r) => (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as Record<string, unknown>);
}

async function complete(tenant: string, instanceId: string, actorId: string, decision: "approve" | "reject", extra: Record<string, unknown> = {}) {
  const t = (await tasksFor(tenant, instanceId))[0]!;
  await q.deliver(COMMANDS.completeTask, {
    id: t.id, tenantId: tenant, instanceId, name: t.name, status: "pending",
    roleRef: t.role_ref, nodeKey: t.node_key, refType: t.ref_type, refId: t.ref_id, decision, ...extra,
  }, { tenantId: tenant, actorId, messageId: randomUUID() });
}

const human = (roles: string[]) => ({ authz: { roles, assigneeAtCheck: null } });

async function limit(tenant: string, scopeRef: string, maxAmount: number, escalateTo: string | null): Promise<void> {
  await sqlAsTenant(tenant, sql`INSERT INTO workflow.authority_limits
    (tenant_id, scope_type, scope_ref, authority_type, currency, max_amount, effective_from, escalate_to_scope_type, escalate_to_ref, status, created_by)
    VALUES (${tenant}, 'role', ${scopeRef}, 'financial', 'INR', ${maxAmount}, '2000-01-01', ${escalateTo ? "role" : null}, ${escalateTo}, 'active', ${randomUUID()})`);
}

describe("DEF-31 — rejecting a payroll run / asset disposal task rejects the owning record", () => {
  it("payroll_run: dispatches payroll.run.reject { id, reason } and the instance ends rejected", async () => {
    const tenant = newTenant(); await provision(tenant);
    const refId = randomUUID();
    const id = await raise(tenant, "payroll_run", refId);
    const checker = randomUUID();
    await complete(tenant, id, checker, "reject", { reason: "wrong month" });
    expect(DISPATCH.payrollRunReject).toBe("payroll.run.reject");
    expect(await outbox(tenant, DISPATCH.payrollRunReject)).toEqual([{ id: refId, tenantId: tenant, rejectedBy: checker, reason: "wrong month" }]);
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toEqual([]);
    expect((await getInstance(tenant, id))?.status).toBe("rejected");
  });

  it("asset_disposal: dispatches asset.dispose.reject { pendingId, reason } and the instance ends rejected", async () => {
    const tenant = newTenant(); await provision(tenant);
    const refId = randomUUID();
    const id = await raise(tenant, "asset_disposal", refId);
    const checker = randomUUID();
    await complete(tenant, id, checker, "reject");
    expect(DISPATCH.assetDisposeReject).toBe("asset.dispose.reject");
    expect(await outbox(tenant, DISPATCH.assetDisposeReject)).toEqual([
      { pendingId: refId, tenantId: tenant, rejectedBy: checker, reason: "Rejected by approver (no reason recorded)" },
    ]);
    expect(await outbox(tenant, DISPATCH.assetDisposeApprove)).toEqual([]);
    expect((await getInstance(tenant, id))?.status).toBe("rejected");
  });

  it("an approve still dispatches the approve command, not the reject", async () => {
    const tenant = newTenant(); await provision(tenant);
    const refId = randomUUID();
    const id = await raise(tenant, "payroll_run", refId);
    await complete(tenant, id, randomUUID(), "approve");
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toHaveLength(1);
    expect(await outbox(tenant, DISPATCH.payrollRunReject)).toEqual([]);
  });
});

describe("DEF-35 — the task engine enforces authority limits on approve", () => {
  it("over the actor's limit but covered up the chain: the task is escalated, nothing is approved or dispatched", async () => {
    const tenant = newTenant(); await provision(tenant);
    await limit(tenant, "finance_officer", 1_000_000, "finance_head");
    await limit(tenant, "finance_head", 10_000_000, null);
    const id = await raise(tenant, "payroll_run", randomUUID(), { amountMinor: "5000000" });
    const approver = randomUUID();
    await complete(tenant, id, approver, "approve", human(["finance_officer"]));

    const task = (await tasksFor(tenant, id))[0]!;
    expect(task).toMatchObject({ status: "pending", role_ref: "finance_head", assignee_id: null });
    expect((await getInstance(tenant, id))?.status).toBe("active");
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toEqual([]);
    expect(await historyActions(tenant, id)).toContain("authority_escalated");
    expect(await outbox(tenant, EVENTS.authorityEscalated)).toEqual([
      expect.objectContaining({ taskId: task.id, amountMinor: "5000000", actorMaxMinor: "1000000", escalatedTo: { scopeType: "role", scopeRef: "finance_head" } }),
    ]);
  });

  it("the covering office can then approve the escalated task", async () => {
    const tenant = newTenant(); await provision(tenant);
    await limit(tenant, "finance_officer", 1_000_000, "finance_head");
    await limit(tenant, "finance_head", 10_000_000, null);
    const refId = randomUUID();
    const id = await raise(tenant, "payroll_run", refId, { amountMinor: 5_000_000 });
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
    await complete(tenant, id, randomUUID(), "approve", human(["finance_head"]));
    expect((await getInstance(tenant, id))?.status).toBe("completed");
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toHaveLength(1);
  });

  it("over every limit in the chain: the decision is refused (task stays pending, not escalated)", async () => {
    const tenant = newTenant(); await provision(tenant);
    await limit(tenant, "finance_officer", 1_000_000, "finance_head");
    await limit(tenant, "finance_head", 10_000_000, null);
    const id = await raise(tenant, "payroll_run", randomUUID(), { amountMinor: "99999999999" });
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
    expect((await tasksFor(tenant, id))[0]).toMatchObject({ status: "pending", role_ref: null });
    expect((await getInstance(tenant, id))?.status).toBe("active");
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toEqual([]);
    expect(await outbox(tenant, EVENTS.authorityEscalated)).toEqual([]);
    expect(await historyActions(tenant, id)).toContain("blocked");
  });

  it("within the actor's limit: approved normally", async () => {
    const tenant = newTenant(); await provision(tenant);
    await limit(tenant, "finance_officer", 1_000_000, "finance_head");
    const id = await raise(tenant, "payroll_run", randomUUID(), { amountMinor: "999999" });
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
    expect((await getInstance(tenant, id))?.status).toBe("completed");
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toHaveLength(1);
  });

  it("not governed: no amount, no active limits, an actor without a limit, or a system completion all pass", async () => {
    const tenant = newTenant(); await provision(tenant);
    // no limits configured at all
    const a = await raise(tenant, "payroll_run", randomUUID(), { amountMinor: "99999999999" });
    await complete(tenant, a, randomUUID(), "approve", human(["finance_officer"]));
    expect((await getInstance(tenant, a))?.status).toBe("completed");
    await limit(tenant, "finance_officer", 1_000, null);
    // matrix exists but the instance carries no amount
    const b = await raise(tenant, "payroll_run", randomUUID());
    await complete(tenant, b, randomUUID(), "approve", human(["finance_officer"]));
    expect((await getInstance(tenant, b))?.status).toBe("completed");
    // matrix exists, actor holds no limit
    const c = await raise(tenant, "payroll_run", randomUUID(), { amountMinor: "99999999999" });
    await complete(tenant, c, randomUUID(), "approve", human(["some_other_role"]));
    expect((await getInstance(tenant, c))?.status).toBe("completed");
    // engine/system completion (no authz) is not an actor's decision
    const d = await raise(tenant, "payroll_run", randomUUID(), { amountMinor: "99999999999" });
    await complete(tenant, d, randomUUID(), "approve");
    expect((await getInstance(tenant, d))?.status).toBe("completed");
  });

  it("a reject is never blocked by the limit", async () => {
    const tenant = newTenant(); await provision(tenant);
    await limit(tenant, "finance_officer", 1_000, null);
    const id = await raise(tenant, "payroll_run", randomUUID(), { amountMinor: "99999999999" });
    await complete(tenant, id, randomUUID(), "reject", { ...human(["finance_officer"]), reason: "no" });
    expect((await getInstance(tenant, id))?.status).toBe("rejected");
  });
});
