/**
 * DEF-49 / GAP-INV-005 -- an inter-store transfer posts to finance (finance.gl.post, type inventory_movement,
 * kind "transfer") and finance books it as a BALANCED pair (Dr stores in / Cr stores out). Real Postgres,
 * in-memory queue. Producer payload is built by inventory; the finance reader is the real pure function.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { MemoryQueue } from "@civitasone/queue";
import type { Queue, Handler } from "@civitasone/queue";
import { runWithTenant, withTenantConsumer } from "@civitasone/db";
import { and, eq } from "drizzle-orm";
import { db, sqlClient } from "../src/shared/db.js";
import { registerMovementConsumers } from "../src/modules/movements/consumer.js";
import { items } from "../src/modules/items/schema.js";
import { stores } from "../src/modules/stores/schema.js";
import { movements, stockBalances, stockLedger } from "../src/modules/movements/schema.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { COMMANDS, INTEGRATION } from "../src/topics.js";
import { parseInventoryMovement, accrualJournal } from "../../finance-service/src/modules/gl/inventory-movement.js";
import { STORES_INVENTORY } from "../../finance-service/src/modules/gl/system-heads.js";

const TENANT = "def49000-0000-4000-8000-0000000000d1";
const ACTOR  = "def49000-0000-4000-8000-0000000000d2";
const ITEM_A = "def49000-0000-4000-8000-0000000000e1";
const ITEM_B = "def49000-0000-4000-8000-0000000000e2";
const STORE_FROM = "def49000-0000-4000-8000-0000000000f1";
const STORE_TO   = "def49000-0000-4000-8000-0000000000f2";

let q: MemoryQueue;

async function cleanup() {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT));
    await tx.delete(stockLedger).where(eq(stockLedger.tenantId, TENANT));
    await tx.delete(movements).where(eq(movements.tenantId, TENANT));
    await tx.delete(stockBalances).where(eq(stockBalances.tenantId, TENANT));
    await tx.delete(items).where(eq(items.tenantId, TENANT));
    await tx.delete(stores).where(eq(stores.tenantId, TENANT));
  }));
}

beforeAll(async () => {
  await cleanup();
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(stores).values([
      { id: STORE_FROM, tenantId: TENANT, name: "DEF49 From", code: "D49-F", createdBy: ACTOR, updatedBy: ACTOR },
      { id: STORE_TO, tenantId: TENANT, name: "DEF49 To", code: "D49-T", createdBy: ACTOR, updatedBy: ACTOR },
    ]);
    await tx.insert(items).values([
      { id: ITEM_A, tenantId: TENANT, name: "D49 A", sku: "D49-A", reorderLevel: 0, reorderQty: 0, createdBy: ACTOR, updatedBy: ACTOR },
      { id: ITEM_B, tenantId: TENANT, name: "D49 B", sku: "D49-B", reorderLevel: 0, reorderQty: 0, createdBy: ACTOR, updatedBy: ACTOR },
    ]);
    await tx.insert(stockBalances).values([
      { tenantId: TENANT, itemId: ITEM_A, storeId: STORE_FROM, onHandQty: 100, avgRateMinor: 500n, currency: "INR" },
      { tenantId: TENANT, itemId: ITEM_B, storeId: STORE_FROM, onHandQty: 50, avgRateMinor: 1200n, currency: "INR" },
    ]);
  }));
  q = new MemoryQueue();
  const raw = q.subscribe.bind(q);
  (q as unknown as Queue).subscribe = ((topic: string, handler: Handler) => raw(topic, withTenantConsumer(handler) as Handler)) as Queue["subscribe"];
  registerMovementConsumers(q as unknown as Queue);
  await q.start();
});
afterAll(async () => { await q.stop(); await cleanup(); await sqlClient.end(); });

describe("DEF-49 transfer GL posting", () => {
  it("a transfer emits finance.gl.post (kind transfer, source cost) that finance books as a balanced journal", async () => {
    const id = randomUUID();
    await q.publish(COMMANDS.transferCreate, {
      messageId: id, type: COMMANDS.transferCreate, tenantId: TENANT, actorId: ACTOR, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id, tenantId: TENANT, fromStoreId: STORE_FROM, toStoreId: STORE_TO, postingDate: "2026-12-01", refNo: "TR-1",
        lines: [{ itemId: ITEM_A, qty: 10 }, { itemId: ITEM_B, qty: 5 }] },
    });
    await q.drain();
    expect(q.dlq, JSON.stringify(q.dlq)).toHaveLength(0);

    const rows = await runWithTenant(TENANT, () => db.transaction((tx) => tx.select().from(outboxMessages)
      .where(and(eq(outboxMessages.tenantId, TENANT), eq(outboxMessages.topic, INTEGRATION.glPost)))));
    expect(rows).toHaveLength(1);
    const payload = rows[0]!.payload as Record<string, unknown>;
    // 10 x 500 + 5 x 1200 = 11000 paise, valued at the carried source cost.
    expect(payload).toMatchObject({
      type: "inventory_movement", movementId: id, kind: "transfer", totalMinor: "11000",
      postingDate: "2026-12-01", storeId: STORE_FROM, toStoreId: STORE_TO, refNo: "TR-1",
    });

    const j = accrualJournal(parseInventoryMovement(payload, "2099-01-01"));
    expect(j.lines).toHaveLength(2);
    expect(j.lines.map((l) => [l.accountCode, String(l.debitMinor), String(l.creditMinor)])).toEqual([
      [STORES_INVENTORY, "11000", "0"],
      [STORES_INVENTORY, "0", "11000"],
    ]);
    const net = j.lines.reduce((s, l) => s + BigInt(String(l.debitMinor)) - BigInt(String(l.creditMinor)), 0n);
    expect(net).toBe(0n);
  });

  it("a refused (over-issuing) transfer emits no GL posting", async () => {
    const id = randomUUID();
    await q.publish(COMMANDS.transferCreate, {
      messageId: id, type: COMMANDS.transferCreate, tenantId: TENANT, actorId: ACTOR, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id, tenantId: TENANT, fromStoreId: STORE_FROM, toStoreId: STORE_TO, postingDate: "2026-12-02",
        lines: [{ itemId: ITEM_A, qty: 99999 }] },
    });
    await q.drain();
    const rows = await runWithTenant(TENANT, () => db.transaction((tx) => tx.select().from(outboxMessages)
      .where(and(eq(outboxMessages.tenantId, TENANT), eq(outboxMessages.topic, INTEGRATION.glPost)))));
    expect(rows.filter((r) => (r.payload as { movementId?: string }).movementId === id)).toHaveLength(0);
  });
});
