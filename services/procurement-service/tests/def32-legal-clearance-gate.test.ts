/**
 * DEF-32 -- legal clearance gate on high-value PO approval (procurement-service).
 *
 * A PO at/above LEGAL_CLEARANCE_THRESHOLD_MINOR (default Rs 1 crore) is approved only when it cites a legal contract review
 * (po.legal_review_id) that legal-service has cleared (legal.contract_review.cleared -> po.legal_clearances). Real
 * consumers + Postgres (RLS), same wiring as m10-po-approval-real-db.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { runWithTenant, withTenantConsumer } from "@civitasone/db";
import type { MemoryQueue, Queue, Handler } from "@civitasone/queue";
import { db, sqlClient } from "../src/shared/db.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { queue } from "../src/shared/infra.js";
import { procurementPos, legalClearances } from "../src/modules/po/schema.js";
import { registerPoConsumers } from "../src/modules/po/consumer.js";
import { registerClearanceConsumers, getLegalClearance } from "../src/modules/clearance/consumer.js";
import { decideLegalGate, legalClearanceThresholdMinor, DEFAULT_LEGAL_CLEARANCE_THRESHOLD_MINOR } from "../src/modules/clearance/gate.js";
import { setModuleKeyFetcher } from "../src/shared/tenant-modules.js";
import { COMMANDS, CONSUMED_EVENTS, EVENTS } from "../src/topics.js";

const memQueue = queue as unknown as MemoryQueue;
const WITH_LEGAL = randomUUID();
const NO_LEGAL = randomUUID();
const OTHER = randomUUID();
const MAKER = randomUUID();
const CHECKER = randomUUID();
const HIGH = DEFAULT_LEGAL_CLEARANCE_THRESHOLD_MINOR; // exactly at the threshold: gated
const LOW = HIGH - 1n;

const inTenant = <T>(tenantId: string, fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>) => runWithTenant(tenantId, () => db.transaction(fn));
const poRow = async (tenantId: string, id: string) => (await inTenant(tenantId, (tx) => tx.select().from(procurementPos).where(eq(procurementPos.id, id))))[0]!;
async function outbox(tenantId: string, topic: string): Promise<Array<Record<string, unknown>>> {
  const rows = await inTenant(tenantId, (tx) => tx.select().from(outboxMessages).where(and(eq(outboxMessages.tenantId, tenantId), eq(outboxMessages.topic, topic))));
  return rows.map((r) => (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as Record<string, unknown>);
}
async function seedPo(tenantId: string, totalMinor: bigint, legalReviewId: string | null = null): Promise<string> {
  const id = randomUUID();
  await inTenant(tenantId, (tx) => tx.insert(procurementPos).values({
    id, tenantId, poNo: `PO-D32-${id.slice(-6)}`, vendorId: randomUUID(), indentRef: "procurement_indent:seed",
    totalMinor, status: "draft", legalReviewId, createdBy: MAKER, updatedBy: MAKER,
  }));
  return id;
}
async function approve(tenantId: string, id: string): Promise<void> {
  await queue.publish(COMMANDS.poApprove, {
    messageId: randomUUID(), type: COMMANDS.poApprove, tenantId, actorId: CHECKER, correlationId: randomUUID(), schemaVersion: "1.0",
    payload: { id, tenantId },
  });
  await memQueue.drain();
}
async function clear(tenantId: string, reviewId: string, contractRef = "CON-1", valueMinor = "2500000000"): Promise<void> {
  await queue.publish(CONSUMED_EVENTS.legalContractCleared, {
    messageId: randomUUID(), type: CONSUMED_EVENTS.legalContractCleared, tenantId, actorId: CHECKER, correlationId: randomUUID(), schemaVersion: "1.0",
    payload: { reviewId, contractRef, valueMinor },
  });
  await memQueue.drain();
}

beforeAll(async () => {
  setModuleKeyFetcher(async (tid) => (tid === NO_LEGAL ? ["finance", "procurement"] : ["finance", "procurement", "legal"]));
  const raw = queue.subscribe.bind(queue);
  (queue as Queue).subscribe = ((t: string, h: Handler) => raw(t, withTenantConsumer(h) as Handler)) as typeof queue.subscribe;
  registerPoConsumers(queue as Queue);
  registerClearanceConsumers(queue as Queue);
  await queue.start();
});
afterAll(async () => { setModuleKeyFetcher(); await queue.stop(); await sqlClient.end(); });

describe("DEF-32 gate decision (pure)", () => {
  it("defaults to Rs 1 crore in paise and honours LEGAL_CLEARANCE_THRESHOLD_MINOR", () => {
    expect(legalClearanceThresholdMinor()).toBe(1_000_000_000n);
    process.env.LEGAL_CLEARANCE_THRESHOLD_MINOR = "500";
    try { expect(legalClearanceThresholdMinor()).toBe(500n); } finally { delete process.env.LEGAL_CLEARANCE_THRESHOLD_MINOR; }
  });
  it("only gates at/above the threshold, only for a tenant with Legal, and needs a cleared review", () => {
    expect(decideLegalGate({ totalMinor: LOW, tenantHasLegal: true, legalReviewId: null, clearedValueMinor: null })).toEqual({ ok: true });
    expect(decideLegalGate({ totalMinor: HIGH, tenantHasLegal: false, legalReviewId: null, clearedValueMinor: null })).toEqual({ ok: true });
    expect(decideLegalGate({ totalMinor: HIGH, tenantHasLegal: true, legalReviewId: null, clearedValueMinor: null })).toMatchObject({ ok: false, code: "LEGAL_CLEARANCE_REQUIRED" });
    expect(decideLegalGate({ totalMinor: HIGH, tenantHasLegal: true, legalReviewId: "r", clearedValueMinor: null })).toMatchObject({ ok: false, code: "LEGAL_CLEARANCE_REQUIRED" });
    expect(decideLegalGate({ totalMinor: HIGH, tenantHasLegal: true, legalReviewId: "r", clearedValueMinor: HIGH })).toEqual({ ok: true });
    expect(decideLegalGate({ totalMinor: HIGH, tenantHasLegal: true, legalReviewId: "r", clearedValueMinor: HIGH - 1n })).toMatchObject({ ok: false });
    expect(decideLegalGate({ totalMinor: HIGH, tenantHasLegal: true, legalReviewId: "r", clearedValueMinor: HIGH * 5n })).toEqual({ ok: true });
  });
});

describe("DEF-32 clearance consumer: durable record", () => {
  it("stores the clearance (survives the cache), is idempotent and is tenant-isolated", async () => {
    const reviewId = randomUUID();
    await clear(WITH_LEGAL, reviewId);
    await clear(WITH_LEGAL, reviewId); // second event for the same review: no duplicate, no error
    const rows = await inTenant(WITH_LEGAL, (tx) => tx.select().from(legalClearances).where(eq(legalClearances.reviewId, reviewId)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ contractRef: "CON-1", valueMinor: "2500000000" });
    expect(await getLegalClearance(WITH_LEGAL, reviewId)).toMatchObject({ reviewId, contractRef: "CON-1" });
    expect(await getLegalClearance(OTHER, reviewId)).toBeNull();
  });
});

describe("DEF-32 PO approval gate", () => {
  it("refuses a high-value PO with no legal review cited (LEGAL_CLEARANCE_REQUIRED), leaving it draft", async () => {
    const id = await seedPo(WITH_LEGAL, HIGH);
    await approve(WITH_LEGAL, id);
    expect((await poRow(WITH_LEGAL, id)).status).toBe("draft");
    const rejected = (await outbox(WITH_LEGAL, EVENTS.poApprovalRejected)).filter((p) => p.poId === id);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({ code: "LEGAL_CLEARANCE_REQUIRED" });
    expect((await outbox(WITH_LEGAL, EVENTS.poApproved)).filter((p) => p.poId === id)).toEqual([]);
  });

  it("refuses while the cited review is not cleared, then approves once legal clears it", async () => {
    const reviewId = randomUUID();
    const id = await seedPo(WITH_LEGAL, HIGH + 5n, reviewId);
    await approve(WITH_LEGAL, id);
    expect((await poRow(WITH_LEGAL, id)).status).toBe("draft");
    expect((await outbox(WITH_LEGAL, EVENTS.poApprovalRejected)).filter((p) => p.poId === id)[0]).toMatchObject({ code: "LEGAL_CLEARANCE_REQUIRED" });

    await clear(WITH_LEGAL, reviewId);
    await approve(WITH_LEGAL, id);
    expect((await poRow(WITH_LEGAL, id)).status).toBe("approved");
  });

  it("value coverage: a review cleared for less than the PO total does not clear it; one that covers it does", async () => {
    const reviewId = randomUUID();
    const id = await seedPo(WITH_LEGAL, HIGH + 1000n, reviewId);
    await clear(WITH_LEGAL, reviewId, "CON-SMALL", "10000000"); // cleared for Rs 1 lakh only
    await approve(WITH_LEGAL, id);
    expect((await poRow(WITH_LEGAL, id)).status).toBe("draft");
    expect((await outbox(WITH_LEGAL, EVENTS.poApprovalRejected)).filter((p) => p.poId === id)[0]).toMatchObject({ code: "LEGAL_CLEARANCE_REQUIRED" });

    const covering = randomUUID();
    const id2 = await seedPo(WITH_LEGAL, HIGH + 1000n, covering);
    await clear(WITH_LEGAL, covering, "CON-BIG", String(HIGH + 1000n)); // exactly the PO total: covers it
    await approve(WITH_LEGAL, id2);
    expect((await poRow(WITH_LEGAL, id2)).status).toBe("approved");
  });

  it("a clearance recorded for another tenant does not clear this tenant's PO", async () => {
    const reviewId = randomUUID();
    await clear(OTHER, reviewId);
    const id = await seedPo(WITH_LEGAL, HIGH, reviewId);
    await approve(WITH_LEGAL, id);
    expect((await poRow(WITH_LEGAL, id)).status).toBe("draft");
  });

  it("does not gate a PO below the threshold", async () => {
    const id = await seedPo(WITH_LEGAL, LOW);
    await approve(WITH_LEGAL, id);
    expect((await poRow(WITH_LEGAL, id)).status).toBe("approved");
  });

  it("does not gate a tenant that has no Legal module", async () => {
    const id = await seedPo(NO_LEGAL, HIGH);
    await approve(NO_LEGAL, id);
    expect((await poRow(NO_LEGAL, id)).status).toBe("approved");
  });
});
