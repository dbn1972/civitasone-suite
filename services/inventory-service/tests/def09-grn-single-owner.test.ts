/**
 * DEF-09 / GAP-INV-001 / AC-INV-008: exactly ONE service posts an accepted GRN per tenant.
 *
 * inventory-service and stock-service both subscribe to procurement.grn.accepted. stock-service asks
 * inventory-service's GET /v1/inventory/ledger-source and writes unless the answer is "inventory"
 * (stock-service/tests/grn-ledger-source.test.ts). inventory-service must therefore post ONLY when that
 * same setting is "inventory". This test drives the real consumer and the real handshake route and counts
 * the postings across both services: for every tenant the total must be exactly 1.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import type { MemoryQueue, Queue, Handler } from "@civitasone/queue";
import { runWithTenant, withTenantConsumer } from "@civitasone/db";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { registerMovementConsumers } from "../src/modules/movements/consumer.js";
import { CONSUMED } from "../src/topics.js";
import { items, tenantSettings } from "../src/modules/items/schema.js";
import { stores } from "../src/modules/stores/schema.js";
import { movements, movementLines, stockBalances, stockLedger } from "../src/modules/movements/schema.js";
import { outboxMessages } from "../src/shared/outbox.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const T_DEFAULT = "d0909090-0000-4000-8000-000000000001"; // no tenant_settings row: default ledgerSource = stock
const T_STOCK = "d0909090-0000-4000-8000-000000000002";   // explicit "stock"
const T_INV = "d0909090-0000-4000-8000-000000000003";     // "inventory"
const ALL = [T_DEFAULT, T_STOCK, T_INV];
const ACTOR = "d0909090-0000-4000-8000-0000000000a1";
const SKU = "DEF09-SKU";

const mq = () => queue as unknown as MemoryQueue;
let app: FastifyInstance;

async function cleanup(): Promise<void> {
  for (const t of ALL) {
    await runWithTenant(t, () => db.transaction(async (tx) => {
      await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, t));
      await tx.delete(stockLedger).where(eq(stockLedger.tenantId, t));
      await tx.delete(movementLines).where(eq(movementLines.tenantId, t));
      await tx.delete(movements).where(eq(movements.tenantId, t));
      await tx.delete(stockBalances).where(eq(stockBalances.tenantId, t));
      await tx.delete(tenantSettings).where(eq(tenantSettings.tenantId, t));
      await tx.delete(items).where(eq(items.tenantId, t));
      await tx.delete(stores).where(eq(stores.tenantId, t));
    }));
  }
}

beforeAll(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("procurement offline in this test"); }));
  const raw = queue.subscribe.bind(queue);
  queue.subscribe = ((topic: string, handler: Handler) => raw(topic, withTenantConsumer(handler) as Handler)) as Queue["subscribe"];
  registerMovementConsumers(queue);
  app = await buildApp();
  await cleanup();
  for (const t of ALL) {
    await runWithTenant(t, () => db.transaction(async (tx) => {
      await tx.insert(items).values({ id: randomUUID(), tenantId: t, name: "DEF09 toner", sku: SKU, reorderLevel: 0, reorderQty: 0, createdBy: ACTOR, updatedBy: ACTOR });
      await tx.insert(stores).values({ id: randomUUID(), tenantId: t, name: "DEF09 store", code: "D09", createdBy: ACTOR, updatedBy: ACTOR });
    }));
  }
  await runWithTenant(T_STOCK, () => db.transaction((tx) => tx.insert(tenantSettings).values({ tenantId: T_STOCK, ledgerSource: "stock", updatedBy: ACTOR })));
  await runWithTenant(T_INV, () => db.transaction((tx) => tx.insert(tenantSettings).values({ tenantId: T_INV, ledgerSource: "inventory", updatedBy: ACTOR })));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await cleanup();
  await app.close();
  await sqlClient.end();
});

async function storeOf(t: string): Promise<string> {
  const rows = await runWithTenant(t, () => db.transaction((tx) => tx.select().from(stores).where(eq(stores.tenantId, t))));
  return rows[0]!.id;
}

async function deliverGrn(tenantId: string, grnId: string, messageId: string = randomUUID()) {
  const poLine = randomUUID();
  await mq().publish(CONSUMED.grnAccepted, {
    messageId, type: CONSUMED.grnAccepted, tenantId, actorId: ACTOR,
    correlationId: `corr-${randomUUID()}`, schemaVersion: "1.0",
    payload: {
      poNo: "PO/2026/0909", grnId, storeId: await storeOf(tenantId),
      items: [{ itemId: poLine, poItemId: poLine, currency: "INR", itemCode: SKU, itemName: "DEF09 toner", itemType: "consumable", rateMinor: "1000", acceptedQty: 2 }],
      poRef: `procurement_po:${randomUUID()}`, vendorId: randomUUID(),
      grossMinor: "2000", poAmountMinor: "2000", grnAmountMinor: "2000",
    },
  });
  await mq().drain();
}

const inventoryReceipts = (t: string, grnId: string) =>
  runWithTenant(t, () => db.transaction((tx) => tx.select().from(movements).where(eq(movements.refNo, grnId))));

/** What stock-service's own consumer decides, via the very route it calls: it writes unless "inventory". */
async function stockServiceWouldPost(t: string): Promise<boolean> {
  const res = await app.inject({
    method: "GET", url: "/v1/inventory/ledger-source",
    headers: { "x-tenant-id": t,
      authorization: `Bearer ${signToken({ sub: ACTOR, tid: t, roles: ["stock_manager"], sid: "sess-def09" }, SECRET, 3600)}` },
  });
  expect(res.statusCode).toBe(200);
  return res.json().data.ledgerSource !== "inventory";
}

describe("DEF-09: one accepted GRN is posted by exactly one service", () => {
  it.each([
    ["default tenant (no settings row, ledgerSource=stock)", T_DEFAULT, 0],
    ["explicit ledgerSource=stock", T_STOCK, 0],
    ["ledgerSource=inventory", T_INV, 1],
  ] as const)("%s: total across both services is exactly 1", async (_n, tenant, inventoryPosts) => {
    const grnId = randomUUID();
    await deliverGrn(tenant, grnId);
    expect(mq().dlq).toHaveLength(0);
    const inv = (await inventoryReceipts(tenant, grnId)).length;
    expect(inv).toBe(inventoryPosts);
    const stock = (await stockServiceWouldPost(tenant)) ? 1 : 0;
    expect(inv + stock).toBe(1);
  });

  it("a stock-ledger tenant leaves no inventory balance, ledger row, GL outbox message or receipt event", async () => {
    const grnId = randomUUID();
    await deliverGrn(T_DEFAULT, grnId);
    const { bal, led, out } = await runWithTenant(T_DEFAULT, () => db.transaction(async (tx) => ({
      bal: await tx.select().from(stockBalances).where(eq(stockBalances.tenantId, T_DEFAULT)),
      led: await tx.select().from(stockLedger).where(eq(stockLedger.tenantId, T_DEFAULT)),
      out: await tx.select().from(outboxMessages).where(eq(outboxMessages.tenantId, T_DEFAULT)),
    })));
    expect([bal.length, led.length, out.length]).toEqual([0, 0, 0]);
  });

  it("a stock-ledger GRN with no store is acked and skipped, not dead-lettered (stock-service owns it)", async () => {
    await mq().publish(CONSUMED.grnAccepted, {
      messageId: randomUUID(), type: CONSUMED.grnAccepted, tenantId: T_DEFAULT, actorId: ACTOR,
      correlationId: "corr-nostore", schemaVersion: "1.0",
      payload: { poNo: "PO/1", grnId: randomUUID(), poRef: "procurement_po:x", vendorId: randomUUID(), grossMinor: "1", poAmountMinor: "1", grnAmountMinor: "1",
        items: [{ itemId: randomUUID(), poItemId: randomUUID(), currency: "INR", itemCode: SKU, itemName: "x", itemType: "consumable", rateMinor: "1", acceptedQty: 1 }] },
    });
    await mq().drain();
    expect(mq().dlq).toHaveLength(0);
  });

  it("inventory ledger: redelivery of the same message posts once (idempotent)", async () => {
    const grnId = randomUUID();
    const messageId = randomUUID();
    await deliverGrn(T_INV, grnId, messageId);
    await deliverGrn(T_INV, grnId, messageId);
    expect(await inventoryReceipts(T_INV, grnId)).toHaveLength(1);
  });

  it("flipping the tenant to inventory hands ownership over: the next GRN posts here", async () => {
    const t = T_STOCK;
    await runWithTenant(t, () => db.transaction((tx) => tx.update(tenantSettings).set({ ledgerSource: "inventory" }).where(eq(tenantSettings.tenantId, t))));
    const grnId = randomUUID();
    await deliverGrn(t, grnId);
    expect(await inventoryReceipts(t, grnId)).toHaveLength(1);
    expect(await stockServiceWouldPost(t)).toBe(false);
  });
});
