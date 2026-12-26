/**
 * tenant-service owns tenants; admin-service mirrors name/domain/status into tenants.admin_tenants. Only `created` was
 * consumed, so a rename (tenant.tenant.updated) or an onboarding/suspension never reached the admin directory and the
 * tenants list / "Active Tenants" tile disagreed. Runs as the non-superuser service role (FORCE RLS applies).
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { MemoryQueue } from "@civitasone/queue";
import { eq } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { adminTenants } from "../src/modules/tenants/schema.js";
import { processed } from "../src/shared/outbox.js";
import { registerTenantConsumers } from "../src/modules/tenants/consumer.js";
import { drainAllQueues } from "../../../vitest.drain";

const T = "f1340000-0000-4000-8000-000000000001";
const T_GHOST = "f1340000-0000-4000-8000-000000000002";
const ACTOR = "f1340000-0000-4000-8000-0000000000aa";
const PLATFORM = "f1340000-0000-4000-8000-0000000000ff";
const MSGS = ["01", "02", "03", "04"].map((n) => `f1340000-0000-4000-8000-0000000000b${n.slice(1)}`);

async function rowOf(id: string) {
  return runWithTenant(id, () => db.transaction((tx) => tx.select().from(adminTenants).where(eq(adminTenants.id, id))));
}
async function wipe() {
  for (const id of [T, T_GHOST]) await runWithTenant(id, () => db.transaction((tx) => tx.delete(adminTenants).where(eq(adminTenants.id, id))));
  for (const m of MSGS) await db.delete(processed).where(eq(processed.messageId, m));
}
const envelope = (messageId: string, type: string, tenantId: string, payload: unknown) => ({
  messageId, type, tenantId, actorId: ACTOR, correlationId: `c-${messageId.slice(-2)}`, schemaVersion: "1.0", payload,
});
const owner = (over: Record<string, unknown> = {}) => ({
  id: T, name: "Renamed Office", domain: "f134-sync.example.in", edition: "govt", status: "active", region: "ap-south-1", residency: "IN", ...over,
});

describe("tenant.tenant.updated / suspended / onboarded -> admin_tenants sync", () => {
  beforeAll(async () => {
    await wipe();
    await runWithTenant(T, () => db.transaction((tx) => tx.insert(adminTenants).values({
      id: T, tenantId: T, name: "Original Office", domain: "f134-sync.example.in", edition: "govt_dept", status: "draft",
      region: "ap-south-1", residency: "IN", settings: {}, createdBy: ACTOR, updatedBy: ACTOR, version: 1,
    })));
  });
  afterAll(async () => { await wipe(); await sqlClient.end(); });

  it("a rename (updated event, payload { tenantId } only) updates name and status from the owner", async () => {
    const fetchTenant = vi.fn().mockResolvedValue(owner());
    const q = new MemoryQueue();
    registerTenantConsumers(q, { fetchTenant });
    await q.publish("tenant.tenant.updated", envelope(MSGS[0]!, "tenant.tenant.updated", PLATFORM, { tenantId: T }));
    await drainAllQueues();
    expect(q.dlq).toEqual([]);
    expect(fetchTenant).toHaveBeenCalledWith(T);
    const [row] = await rowOf(T);
    expect(row).toMatchObject({ id: T, name: "Renamed Office", domain: "f134-sync.example.in", status: "active", edition: "govt_dept" });
  });

  it("a suspension updates status", async () => {
    const q = new MemoryQueue();
    registerTenantConsumers(q, { fetchTenant: vi.fn().mockResolvedValue(owner({ status: "suspended" })) });
    await q.publish("tenant.tenant.suspended", envelope(MSGS[1]!, "tenant.tenant.suspended", T, { tenantId: T, reason: "r" }));
    await drainAllQueues();
    expect(q.dlq).toEqual([]);
    expect((await rowOf(T))[0]).toMatchObject({ name: "Renamed Office", status: "suspended" });
  });

  it("a redelivered, already-processed event is acked without calling tenant-service", async () => {
    const fetchTenant = vi.fn();
    const q = new MemoryQueue();
    registerTenantConsumers(q, { fetchTenant });
    await q.publish("tenant.tenant.updated", envelope(MSGS[0]!, "tenant.tenant.updated", T, { tenantId: T }));
    await drainAllQueues();
    expect(fetchTenant).not.toHaveBeenCalled();
    expect(q.dlq).toEqual([]);
  });

  it("a tenant unknown to tenant-service goes to the DLQ without retry", async () => {
    const q = new MemoryQueue({ maxAttempts: 5 });
    registerTenantConsumers(q, { fetchTenant: vi.fn().mockResolvedValue(null) });
    await q.publish("tenant.tenant.updated", envelope(MSGS[2]!, "tenant.tenant.updated", T_GHOST, { tenantId: T_GHOST }));
    await drainAllQueues();
    expect(q.dlq).toHaveLength(1);
  });

  it("a tenant not yet registered in admin is left for the created event (no row invented)", async () => {
    const q = new MemoryQueue();
    registerTenantConsumers(q, { fetchTenant: vi.fn().mockResolvedValue(owner({ id: T_GHOST })) });
    await q.publish("tenant.tenant.updated", envelope(MSGS[3]!, "tenant.tenant.updated", T_GHOST, { tenantId: T_GHOST }));
    await drainAllQueues();
    expect(q.dlq).toEqual([]);
    expect(await rowOf(T_GHOST)).toHaveLength(0);
  });
});
