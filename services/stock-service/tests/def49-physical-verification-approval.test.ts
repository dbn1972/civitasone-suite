/**
 * DEF-49 / GAP-INV-002 -- legacy physical verification is gated behind maker-checker.
 * A recorded count is pending_approval and moves NO stock; only an approval by a DIFFERENT actor adjusts on-hand.
 * Real Postgres, in-memory queue (production tenant wrapping).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, and } from "drizzle-orm";
import { MemoryQueue, type Queue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { stockValuationRates } from "../src/modules/valuation/schema.js";
import { stockLedger } from "../src/modules/ledger/schema.js";
import { physicalVerifications } from "../src/modules/entry/schema.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { registerEntryConsumers } from "../src/modules/entry/consumer.js";
import { COMMANDS } from "../src/topics.js";

const TENANT    = "def49000-0000-4000-8000-000000000001";
const MAKER     = "def49000-0000-4000-8000-0000000000a1";
const CHECKER   = "def49000-0000-4000-8000-0000000000b2";
const WAREHOUSE = "def49000-0000-4000-8000-0000000000c3";

function tenantWrapped(queue: Queue): Queue {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = queue as any;
  const raw = q.subscribe.bind(q);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q.subscribe = (topic: string, handler: (msg: any) => Promise<void>) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    raw(topic, (msg: any) => runWithTenant(msg.tenantId, () => handler(msg)));
  return queue;
}

async function clean() {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT));
    await tx.delete(stockLedger).where(eq(stockLedger.tenantId, TENANT));
    await tx.delete(stockValuationRates).where(eq(stockValuationRates.tenantId, TENANT));
    await tx.delete(physicalVerifications).where(eq(physicalVerifications.tenantId, TENANT));
  }));
}
const onHand = (itemId: string) => runWithTenant(TENANT, () => db.transaction(async (tx) => {
  const r = await tx.select().from(stockValuationRates)
    .where(and(eq(stockValuationRates.tenantId, TENANT), eq(stockValuationRates.itemId, itemId)));
  return r[0]?.qty ?? 0;
}));
const record = (id: string) => runWithTenant(TENANT, () => db.transaction(async (tx) =>
  (await tx.select().from(physicalVerifications).where(eq(physicalVerifications.id, id)))[0]));
const ledgerRows = (itemId: string) => runWithTenant(TENANT, () => db.transaction((tx) =>
  tx.select().from(stockLedger).where(and(eq(stockLedger.tenantId, TENANT), eq(stockLedger.itemId, itemId)))));

let q: MemoryQueue;
const env = (type: string, actorId: string, payload: Record<string, unknown>) => ({
  messageId: randomUUID(), type, tenantId: TENANT, actorId, correlationId: randomUUID(), schemaVersion: "1.0", payload,
});
async function record_(itemId: string, countedQty: number) {
  const id = randomUUID();
  await q.publish(COMMANDS.physicalCreate, env(COMMANDS.physicalCreate, MAKER, {
    id, tenantId: TENANT, warehouseId: WAREHOUSE, postingDate: "2026-12-01", items: [{ itemId, countedQty }],
  }));
  await q.drain();
  return id;
}

beforeAll(async () => { await clean(); });
beforeEach(async () => {
  await clean();
  q = tenantWrapped(new MemoryQueue()) as unknown as MemoryQueue;
  registerEntryConsumers(q as unknown as Queue);
  await q.start();
});
afterAll(async () => { await clean(); await sqlClient.end(); });

describe("DEF-49 physical verification maker-checker", () => {
  it("an unapproved physical-verification count does NOT change stock", async () => {
    const itemId = randomUUID();
    const id = await record_(itemId, 40);
    expect(q.dlq, JSON.stringify(q.dlq)).toHaveLength(0);
    expect((await record(id))?.status).toBe("pending_approval");
    expect(await onHand(itemId)).toBe(0);
    expect(await ledgerRows(itemId)).toHaveLength(0);
  });

  it("an approval by a different actor adjusts stock to the counted quantity", async () => {
    const itemId = randomUUID();
    const id = await record_(itemId, 40);
    await q.publish(COMMANDS.physicalApprove, env(COMMANDS.physicalApprove, CHECKER, { id, tenantId: TENANT }));
    await q.drain();
    expect(q.dlq, JSON.stringify(q.dlq)).toHaveLength(0);
    expect(await onHand(itemId)).toBe(40);
    const rows = await ledgerRows(itemId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.voucherType).toBe("adjustment");
    const rec = await record(id);
    expect(rec?.status).toBe("approved");
    expect(rec?.approvedBy).toBe(CHECKER);
  });

  it("the maker cannot approve their own count (consumer guard, even via a direct publish)", async () => {
    const itemId = randomUUID();
    const id = await record_(itemId, 40);
    await q.publish(COMMANDS.physicalApprove, env(COMMANDS.physicalApprove, MAKER, { id, tenantId: TENANT }));
    await q.drain();
    expect((await record(id))?.status).toBe("pending_approval");
    expect(await onHand(itemId)).toBe(0);
  });

  it("a rejected count never changes stock and cannot be approved afterwards", async () => {
    const itemId = randomUUID();
    const id = await record_(itemId, 40);
    await q.publish(COMMANDS.physicalReject, env(COMMANDS.physicalReject, CHECKER, { id, tenantId: TENANT, reason: "recount" }));
    await q.drain();
    expect((await record(id))?.status).toBe("rejected");
    await q.publish(COMMANDS.physicalApprove, env(COMMANDS.physicalApprove, CHECKER, { id, tenantId: TENANT }));
    await q.drain();
    expect(await onHand(itemId)).toBe(0);
    expect((await record(id))?.status).toBe("rejected");
  });

  it("a second approval of the same count does not adjust twice", async () => {
    const itemId = randomUUID();
    const id = await record_(itemId, 40);
    await q.publish(COMMANDS.physicalApprove, env(COMMANDS.physicalApprove, CHECKER, { id, tenantId: TENANT }));
    await q.publish(COMMANDS.physicalApprove, env(COMMANDS.physicalApprove, CHECKER, { id, tenantId: TENANT }));
    await q.drain();
    expect(await ledgerRows(itemId)).toHaveLength(1);
    expect(await onHand(itemId)).toBe(40);
  });
});
