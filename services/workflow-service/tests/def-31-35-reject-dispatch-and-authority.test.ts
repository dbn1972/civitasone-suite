/**
 * DEF-31 + DEF-35 (real Postgres, NOBYPASSRLS app role). The owning services' HTTP reads are stubbed at global fetch,
 * so the REAL amount-client + create path + completion consumer run end to end (nothing injects context.amountMinor
 * for a financial ref type).
 *
 * DEF-31 — rejecting a `payroll_run` / `asset_disposal` inbox task closed the instance "rejected" but dispatched
 *   no command, leaving the run / pending disposal approvable. Now it dispatches payroll.run.reject /
 *   asset.dispose.reject (handled by payroll-service / asset-service).
 * DEF-35 — the task engine never consulted the CAP-025 authority matrix. An APPROVE by a human over their limit is
 *   now escalated to the covering office (or refused when none covers it); the task stays pending, nothing
 *   dispatches, and an authority-escalated event is emitted.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from "vitest";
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
  vi.unstubAllGlobals();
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


// ---- owning-service stubs: what payroll / asset / procurement answer to workflow's internal reads ----
const amounts = new Map<string, string>();
let down = false;
const fetchCalls: string[] = [];
beforeEach(() => {
  amounts.clear(); down = false; fetchCalls.length = 0;
  vi.stubGlobal("fetch", async (input: unknown, init?: { body?: string }) => {
    const u = String(input);
    fetchCalls.push(u);
    if (down) return new Response("nope", { status: 503 });
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    const pr = /\/v1\/payroll\/runs\/([0-9a-f-]{36})$/.exec(u);
    if (pr) return amounts.has(pr[1]!) ? json({ id: pr[1], grossMinor: amounts.get(pr[1]!), netMinor: amounts.get(pr[1]!) }) : new Response("{}", { status: 404 });
    const m = /pending-disposals\/([0-9a-f-]+)\/amount/.exec(u);
    if (m) return amounts.has(m[1]!) ? json({ data: { amountMinor: amounts.get(m[1]!) } }) : new Response("{}", { status: 404 });
    if (u.includes("/v1/procurement/approvals/ref-summaries")) {
      const refs = (JSON.parse(init?.body ?? "{}") as { refs: Array<{ refType: string; refId: string }> }).refs;
      return json({ data: refs.filter((r) => amounts.has(r.refId)).map((r) => ({ ...r, amountMinor: amounts.get(r.refId) })) });
    }
    return new Response("unexpected " + u, { status: 500 });
  });
});

async function setup(tenant: string): Promise<void> {
  await limit(tenant, "finance_officer", 1_000_000, "finance_head");
  await limit(tenant, "finance_head", 10_000_000, null);
}

describe("DEF-35 — the task engine enforces authority limits on approve (amount read from the owning record)", () => {
  it("payroll_run created the NORMAL way (no amountMinor in context), over the officer's limit: escalated to finance_head", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const refId = randomUUID(); amounts.set(refId, "5000000");
    const id = await raise(tenant, "payroll_run", refId); // context is {} -- nothing injected
    expect((await getInstance(tenant, id))?.context).toEqual({});
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));

    const task = (await tasksFor(tenant, id))[0]!;
    expect(task).toMatchObject({ status: "pending", role_ref: "finance_head", assignee_id: null });
    expect((await getInstance(tenant, id))?.status).toBe("active");
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toEqual([]);
    expect(await historyActions(tenant, id)).toContain("authority_escalated");
    expect(await outbox(tenant, EVENTS.authorityEscalated)).toEqual([
      expect.objectContaining({ taskId: task.id, amountMinor: "5000000", actorMaxMinor: "1000000", escalatedTo: { scopeType: "role", scopeRef: "finance_head" } }),
    ]);
  });

  it("the covering office then approves the escalated payroll run", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const refId = randomUUID(); amounts.set(refId, "5000000");
    const id = await raise(tenant, "payroll_run", refId);
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
    await complete(tenant, id, randomUUID(), "approve", human(["finance_head"]));
    expect((await getInstance(tenant, id))?.status).toBe("completed");
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toHaveLength(1);
  });

  it("a creator-supplied context amount cannot lower a financial record's amount", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const refId = randomUUID(); amounts.set(refId, "5000000");
    const id = await raise(tenant, "payroll_run", refId, { amountMinor: "1" });
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
    expect((await tasksFor(tenant, id))[0]).toMatchObject({ status: "pending", role_ref: "finance_head" });
  });

  it("BYPASS CLOSED: a creator-chosen context.authorityType cannot steer a financial record out of the financial matrix", async () => {
    for (const refType of ["payroll_run", "asset_disposal", "procurement_po"]) {
      const tenant = newTenant(); await provision(tenant); await setup(tenant); // financial limits ONLY
      const refId = randomUUID(); amounts.set(refId, "5000000");
      const id = await raise(tenant, refType, refId, { authorityType: "administrative" });
      await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
      expect((await tasksFor(tenant, id))[0], refType).toMatchObject({ status: "pending", role_ref: "finance_head" });
      expect((await getInstance(tenant, id))?.status, refType).toBe("active");
      expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toEqual([]);
      expect(await outbox(tenant, DISPATCH.assetDisposeApprove)).toEqual([]);
    }
  });

  it("an administrative-only tenant makes no owning-service call for a financial record (no financial limits to apply)", async () => {
    const tenant = newTenant(); await provision(tenant);
    await sqlAsTenant(tenant, sql`INSERT INTO workflow.authority_limits
      (tenant_id, scope_type, scope_ref, authority_type, currency, max_amount, effective_from, status, created_by)
      VALUES (${tenant}, 'role', 'finance_officer', 'administrative', 'INR', 1, '2000-01-01', 'active', ${randomUUID()})`);
    const refId = randomUUID(); amounts.set(refId, "99999999999");
    const id = await raise(tenant, "payroll_run", refId);
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
    expect(fetchCalls.filter((u) => u.includes("payroll"))).toEqual([]);
    expect((await getInstance(tenant, id))?.status).toBe("completed");
  });

  it("over every limit in the chain: refused (task stays pending, not escalated)", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const refId = randomUUID(); amounts.set(refId, "99999999999");
    const id = await raise(tenant, "payroll_run", refId);
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
    expect((await tasksFor(tenant, id))[0]).toMatchObject({ status: "pending", role_ref: null });
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toEqual([]);
    expect(await outbox(tenant, EVENTS.authorityEscalated)).toEqual([]);
    expect(await historyActions(tenant, id)).toContain("blocked");
  });

  it("within the actor's limit: approved normally", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const refId = randomUUID(); amounts.set(refId, "999999");
    const id = await raise(tenant, "payroll_run", refId);
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
    expect((await getInstance(tenant, id))?.status).toBe("completed");
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toHaveLength(1);
  });

  it("asset_disposal and procurement_po are governed too (amount from asset book value / PO total)", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const a = randomUUID(); amounts.set(a, "5000000");
    const ia = await raise(tenant, "asset_disposal", a);
    await complete(tenant, ia, randomUUID(), "approve", human(["finance_officer"]));
    expect((await tasksFor(tenant, ia))[0]).toMatchObject({ status: "pending", role_ref: "finance_head" });
    expect(await outbox(tenant, DISPATCH.assetDisposeApprove)).toEqual([]);
    const po = randomUUID(); amounts.set(po, "5000000");
    const ip = await raise(tenant, "procurement_po", po);
    await complete(tenant, ip, randomUUID(), "approve", human(["finance_officer"]));
    expect((await tasksFor(tenant, ip))[0]).toMatchObject({ status: "pending", role_ref: "finance_head" });
  });

  it("FAIL CLOSED: tenant has limits and the actor holds NO limit -> refused (no limit = no authority)", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const refId = randomUUID(); amounts.set(refId, "100");
    const id = await raise(tenant, "payroll_run", refId);
    await complete(tenant, id, randomUUID(), "approve", human(["some_other_role"]));
    expect((await tasksFor(tenant, id))[0]).toMatchObject({ status: "pending" });
    expect((await getInstance(tenant, id))?.status).toBe("active");
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toEqual([]);
    expect(await historyActions(tenant, id)).toContain("blocked");
  });

  it("FAIL CLOSED: the owning service is unavailable -> the approval is NOT applied (retry/dead-letter), never a silent pass", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const refId = randomUUID(); amounts.set(refId, "100");
    const id = await raise(tenant, "payroll_run", refId);
    down = true;
    await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"])).catch(() => undefined);
    expect((await tasksFor(tenant, id))[0]).toMatchObject({ status: "pending" });
    expect(await outbox(tenant, DISPATCH.payrollRunApprove)).toEqual([]);
  });

  it("FAIL CLOSED: a malformed context amount on a non-financial instance is refused, not ignored", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    for (const bad of ["100.50", "1,00,000", "-5", "1234567890123456789", 1.5, 2 ** 60]) {
      const id = await raise(tenant, "leave_app", randomUUID(), { amountMinor: bad });
      await complete(tenant, id, randomUUID(), "approve", human(["finance_officer"]));
      expect((await tasksFor(tenant, id))[0], String(bad)).toMatchObject({ status: "pending" });
      expect((await getInstance(tenant, id))?.status, String(bad)).toBe("active");
    }
  });

  it("non-financial ref type with a valid context amount is governed; without one it is not", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const over = await raise(tenant, "leave_app", randomUUID(), { amountMinor: "5000000" });
    await complete(tenant, over, randomUUID(), "approve", human(["finance_officer"]));
    expect((await tasksFor(tenant, over))[0]).toMatchObject({ status: "pending", role_ref: "finance_head" });
    const none = await raise(tenant, "leave_app", randomUUID());
    await complete(tenant, none, randomUUID(), "approve", human(["finance_officer"]));
    expect((await getInstance(tenant, none))?.status).toBe("completed");
  });

  it("not governed: a tenant with no active limits (no owning-service call is even made), or a system completion", async () => {
    const tenant = newTenant(); await provision(tenant);
    const refId = randomUUID(); amounts.set(refId, "99999999999");
    const a = await raise(tenant, "payroll_run", refId);
    await complete(tenant, a, randomUUID(), "approve", human(["finance_officer"]));
    expect((await getInstance(tenant, a))?.status).toBe("completed");
    expect(fetchCalls.filter((u) => u.includes("payroll"))).toEqual([]);
    await setup(tenant);
    const r2 = randomUUID(); amounts.set(r2, "99999999999");
    const d = await raise(tenant, "payroll_run", r2);
    await complete(tenant, d, randomUUID(), "approve"); // engine/system completion: no authz
    expect((await getInstance(tenant, d))?.status).toBe("completed");
  });

  it("a reject is never blocked by the limit", async () => {
    const tenant = newTenant(); await provision(tenant); await setup(tenant);
    const refId = randomUUID(); amounts.set(refId, "99999999999");
    const id = await raise(tenant, "payroll_run", refId);
    await complete(tenant, id, randomUUID(), "reject", { ...human(["finance_officer"]), reason: "no" });
    expect((await getInstance(tenant, id))?.status).toBe("rejected");
  });
});
