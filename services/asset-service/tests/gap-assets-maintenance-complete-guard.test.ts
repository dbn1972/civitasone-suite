/**
 * W4 / PR #2635 follow-up — asset work-order completion lifecycle guard.
 *
 * PATCH /v1/assets/work-orders/:id/complete used to publish the completion command (and, via the
 * consumer, enqueue the GL maintenance journal) with NO existence/status check. The web UI hides the
 * Complete button for a finished job, but a direct API call could re-complete a work order and re-post
 * its maintenance journal — double-posting to the ledger (a financial-integrity bug).
 *
 * The fix mirrors approveWriteoffRequest in verification/commands.ts:
 *   - route/command: 404 when the work order does not exist, 409 CONFLICT when it is not "open",
 *     BEFORE anything is enqueued;
 *   - consumer: a second completion that still reaches the handler (replay, or a race that passed the
 *     route guard) is a no-op — the GL journal is NOT re-enqueued.
 *
 * These assert the NEW behaviour and FAIL on the old code (old route: 202; old consumer: 2nd journal).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { db, sqlClient } from "../src/shared/db.js";
import { assetAssets } from "../src/modules/register/schema.js";
import { assetSettings } from "../src/modules/enterprise/schema.js";
import { assetWorkOrders } from "../src/modules/maintenance/schema.js";
import { registerMaintenanceConsumers } from "../src/modules/maintenance/consumer.js";
import { COMMANDS } from "../src/topics.js";
import * as repo from "../src/modules/maintenance/repo.js";
import { drainOrFail } from "../../../vitest.drain";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";

// Unique hex-only "…00000c0e<n>" suffix for this file.
const TENANT = "11111111-aaaa-4000-8000-00000c0e0001";
const ACTOR  = "22222222-bbbb-4000-8000-00000c0e0001";
const ASSET  = "33333333-cccc-4000-8000-00000c0e0001";

const token = () => signToken({ sub: ACTOR, tid: TENANT, roles: ["asset_manager", "asset_admin", "super_admin"], sid: "s-woguard" }, SECRET, 3600);

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
function asTenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return runWithTenant(TENANT, () => db.transaction(fn)) as Promise<T>;
}

async function cleanup(): Promise<void> {
  await sqlClient`delete from _outbox.messages where tenant_id = ${TENANT}`;
  await asTenant(async (tx) => {
    await tx.delete(assetWorkOrders).where(eq(assetWorkOrders.tenantId, TENANT));
    await tx.delete(assetAssets).where(eq(assetAssets.tenantId, TENANT));
    await tx.delete(assetSettings).where(eq(assetSettings.tenantId, TENANT));
  });
}

/** finance.gl.post messages for THIS tenant's maintenance journal, in the outbox. */
async function maintenanceJournalCount(): Promise<number> {
  const rows = await sqlClient`
    select count(*)::int as n from _outbox.messages
    where tenant_id = ${TENANT} and topic = 'finance.gl.post' and payload->>'type' = 'asset_maintenance'`;
  return (rows[0] as { n: number }).n;
}

/** Drive one workOrderComplete command through a fresh consumer against the real DB. */
async function completeViaConsumer(workOrderId: string): Promise<void> {
  const q = new MemoryQueue();
  registerMaintenanceConsumers(q);
  await q.start();
  await q.publish(COMMANDS.workOrderComplete, {
    messageId: randomUUID(), type: COMMANDS.workOrderComplete,
    tenantId: TENANT, actorId: ACTOR, correlationId: "corr-wo-complete", schemaVersion: "1.0",
    payload: { id: workOrderId, tenantId: TENANT, completedDate: "2026-07-02", costMinor: 50000, currency: "INR" },
  });
  await drainOrFail(q);
  await q.stop();
}

/** Seed an OPEN work order via the create consumer. */
async function seedOpenWorkOrder(): Promise<string> {
  const id = randomUUID();
  const q = new MemoryQueue();
  registerMaintenanceConsumers(q);
  await q.start();
  await q.publish(COMMANDS.workOrderCreate, {
    messageId: randomUUID(), type: COMMANDS.workOrderCreate,
    tenantId: TENANT, actorId: ACTOR, correlationId: "corr-wo-create", schemaVersion: "1.0",
    payload: { id, tenantId: TENANT, assetId: ASSET, scheduledDate: "2026-07-01", maintenanceType: "corrective" },
  });
  await drainOrFail(q);
  await q.stop();
  return id;
}

let app: FastifyInstance;

beforeAll(async () => {
  await cleanup();
  app = await buildAppOnce();
  // Maintenance GL heads configured and distinct → a completion posts a real journal (not deferred).
  await asTenant((tx) => tx.insert(assetSettings).values({
    tenantId: TENANT, maintenanceExpenseAccountCode: "5200", apControlAccountCode: "2100", updatedBy: ACTOR,
  }).onConflictDoNothing());
  await asTenant((tx) => tx.insert(assetAssets).values({
    id: ASSET, tenantId: TENANT, name: "Pump Set 7.5HP", code: "PS-075", categoryId: randomUUID(),
    acquisitionDate: "2024-01-01", createdBy: ACTOR, updatedBy: ACTOR,
  }));
});

async function buildAppOnce(): Promise<FastifyInstance> {
  const { buildApp } = await import("../src/app.js");
  const a = await buildApp();
  await a.ready();
  return a;
}

afterAll(async () => {
  await cleanup();
  await app.close();
  await sqlClient.end();
});

describe("asset work-order complete — lifecycle guard (no double GL posting)", () => {
  it("route 404s when the work order does not exist, enqueuing nothing", async () => {
    const before = await maintenanceJournalCount();
    const res = await app.inject({
      method: "PATCH", url: `/v1/assets/work-orders/${randomUUID()}/complete`,
      headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
      payload: { completedDate: "2026-07-02", costMinor: 50000 },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("NOT_FOUND");
    expect(await maintenanceJournalCount()).toBe(before); // nothing enqueued
  });

  it("completes an open work order once and posts exactly one maintenance journal", async () => {
    const wo = await seedOpenWorkOrder();
    expect((await runWithTenant(TENANT, () => repo.findWorkOrderById(wo, TENANT)))?.status).toBe("open");

    await completeViaConsumer(wo);

    const row = await runWithTenant(TENANT, () => repo.findWorkOrderById(wo, TENANT));
    expect(row?.status).toBe("completed");
    expect(row?.completedDate).toBe("2026-07-02");
    expect(await maintenanceJournalCount()).toBe(1);
  });

  it("a SECOND complete on the same work order 409s at the route and does NOT re-publish", async () => {
    const wo = await seedOpenWorkOrder();
    await completeViaConsumer(wo);
    const journalsAfterFirst = await maintenanceJournalCount();

    const res = await app.inject({
      method: "PATCH", url: `/v1/assets/work-orders/${wo}/complete`,
      headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
      payload: { completedDate: "2026-07-05", costMinor: 99999 },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("CONFLICT");

    // No second journal was enqueued, and the completed row is untouched.
    expect(await maintenanceJournalCount()).toBe(journalsAfterFirst);
    const row = await runWithTenant(TENANT, () => repo.findWorkOrderById(wo, TENANT));
    expect(row?.completedDate).toBe("2026-07-02"); // not 2026-07-05
    expect(row?.costMinor).toBe(50000n);           // not 99999
  });

  it("consumer is idempotent: a replayed complete command posts no second journal", async () => {
    const wo = await seedOpenWorkOrder();
    await completeViaConsumer(wo);
    const journalsAfterFirst = await maintenanceJournalCount();

    // Replay / a race that bypassed the route guard: a fresh messageId delivering the same completion.
    await completeViaConsumer(wo);

    expect(await maintenanceJournalCount()).toBe(journalsAfterFirst);
    const row = await runWithTenant(TENANT, () => repo.findWorkOrderById(wo, TENANT));
    expect(row?.status).toBe("completed");
    expect(row?.costMinor).toBe(50000n);
  });

  it("two concurrent completions post exactly one journal (closes the race the route guard cannot)", async () => {
    const wo = await seedOpenWorkOrder();
    const before = await maintenanceJournalCount();
    // Both completions pass the route guard and the consumer's early status read (status still "open" when
    // each reads it); the conditional UPDATE + row lock must let only ONE of them post the GL journal.
    await Promise.all([completeViaConsumer(wo), completeViaConsumer(wo)]);
    expect(await maintenanceJournalCount()).toBe(before + 1);
    const row = await runWithTenant(TENANT, () => repo.findWorkOrderById(wo, TENANT));
    expect(row?.status).toBe("completed");
  });
});
