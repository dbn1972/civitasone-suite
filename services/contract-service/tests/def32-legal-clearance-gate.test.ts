/**
 * DEF-32 -- legal clearance gate on contract activation (contract-service).
 *
 * contract-service consumes legal.contract_review.cleared (recorded in contracts.contract_legal_clearances) and refuses to
 * activate a contract at/above LEGAL_CLEARANCE_THRESHOLD_MINOR (default Rs 1 crore) until its review is cleared. Applies only
 * to a tenant with the Legal module. Real routes + consumers + Postgres (RLS), wired like def36-approval-matrix-enforcement.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import { MemoryQueue } from "@civitasone/queue";
import { runWithTenant, withTenantConsumer } from "@civitasone/db";
import type { Queue, Handler } from "@civitasone/queue";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue as infraQueue } from "../src/shared/infra.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { contractContracts, contractLegalClearances } from "../src/modules/contracts/schema.js";
import { registerContractConsumers } from "../src/modules/contracts/consumer.js";
import { registerLegalClearanceConsumers } from "../src/modules/contracts/legal-consumer.js";
import { assertLegalCleared, legalClearanceThresholdMinor, DEFAULT_LEGAL_CLEARANCE_THRESHOLD_MINOR } from "../src/modules/contracts/legal-gate.js";
import { setModuleKeyFetcher } from "../src/shared/tenant-modules.js";
import { COMMANDS, CONSUMED_EVENTS } from "../src/topics.js";

const WITH_LEGAL = randomUUID();
const NO_LEGAL = randomUUID();
const MAKER = "00000000-d32a-4000-8000-0000000000a1";
const CHECKER = "00000000-d32a-4000-8000-0000000000a2";
const SECRET = process.env.JWT_SECRET ?? "";
const HIGH = DEFAULT_LEGAL_CLEARANCE_THRESHOLD_MINOR;
const LOW = HIGH - 1n;

const as = (tenantId: string, sub: string) => ({
  authorization: `Bearer ${signToken({ sub, tid: tenantId, roles: ["procurement_admin", "super_admin"] }, SECRET, 3600)}`,
});
const inTenant = <T>(tenantId: string, fn: (tx: typeof db) => Promise<T>) =>
  runWithTenant(tenantId, () => db.transaction(async (tx) => fn(tx as unknown as typeof db)));

function wireTenantAwareQueue<Q extends Queue>(q: Q): Q {
  const rawSubscribe = q.subscribe.bind(q);
  q.subscribe = ((topic: string, handler: Handler) =>
    rawSubscribe(topic, withTenantConsumer(handler) as Handler)) as typeof q.subscribe;
  return q;
}

async function wipe() {
  for (const t of [WITH_LEGAL, NO_LEGAL]) {
    await inTenant(t, async (tx) => {
      await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, t));
      await tx.delete(contractLegalClearances).where(eq(contractLegalClearances.tenantId, t));
      await tx.delete(contractContracts).where(eq(contractContracts.tenantId, t));
    });
  }
}

async function seed(tenantId: string, valueMinor: bigint): Promise<{ id: string; contractNo: string }> {
  const id = randomUUID();
  const contractNo = `D32-${id.slice(0, 8)}`;
  await inTenant(tenantId, (tx) => tx.insert(contractContracts).values({
    id, tenantId, contractNo, vendorId: randomUUID(), title: "DEF-32", valueMinor, currency: "INR",
    startDate: "2026-07-01", expiry: "2027-06-30", status: "approved", createdBy: MAKER, updatedBy: MAKER,
  }));
  return { id, contractNo };
}
const status = async (tenantId: string, id: string) =>
  (await inTenant(tenantId, (tx) => tx.select().from(contractContracts).where(eq(contractContracts.id, id))))[0]!.status;

describe("DEF-32 gate decision (pure)", () => {
  it("defaults to Rs 1 crore in paise and honours LEGAL_CLEARANCE_THRESHOLD_MINOR", () => {
    expect(legalClearanceThresholdMinor()).toBe(1_000_000_000n);
    process.env.LEGAL_CLEARANCE_THRESHOLD_MINOR = "42";
    try { expect(legalClearanceThresholdMinor()).toBe(42n); } finally { delete process.env.LEGAL_CLEARANCE_THRESHOLD_MINOR; }
  });
  it("throws LEGAL_CLEARANCE_REQUIRED only for a high-value, uncleared contract of a tenant with Legal", () => {
    expect(() => assertLegalCleared({ valueMinor: HIGH, tenantHasLegal: true, clearedValueMinor: null })).toThrow(/LEGAL_CLEARANCE_REQUIRED/);
    expect(() => assertLegalCleared({ valueMinor: HIGH, tenantHasLegal: true, clearedValueMinor: HIGH })).not.toThrow();
    expect(() => assertLegalCleared({ valueMinor: HIGH, tenantHasLegal: false, clearedValueMinor: null })).not.toThrow();
    expect(() => assertLegalCleared({ valueMinor: LOW, tenantHasLegal: true, clearedValueMinor: null })).not.toThrow();
    expect(() => assertLegalCleared({ valueMinor: HIGH, tenantHasLegal: true, clearedValueMinor: HIGH - 1n })).toThrow(/LEGAL_CLEARANCE_REQUIRED/);
    expect(() => assertLegalCleared({ valueMinor: HIGH, tenantHasLegal: true, clearedValueMinor: HIGH * 3n })).not.toThrow();
  });
});

describe("DEF-32 contract activation gated on legal.contract_review.cleared", () => {
  let app: FastifyInstance;
  const q = infraQueue as unknown as MemoryQueue;

  beforeAll(async () => {
    setModuleKeyFetcher(async (tid) => (tid === NO_LEGAL ? ["contracts"] : ["contracts", "legal"]));
    await wipe();
    app = await buildApp();
    const wired = wireTenantAwareQueue(q);
    registerContractConsumers(wired);
    registerLegalClearanceConsumers(wired);
    await q.start();
  });
  afterAll(async () => { setModuleKeyFetcher(); await q.drain(); await app.close(); await wipe(); await sqlClient.end(); });

  const activate = (tenantId: string, id: string, sub = CHECKER) =>
    app.inject({ method: "POST", url: `/v1/contract/contracts/${id}/activate`, headers: as(tenantId, sub), payload: {} });
  const clear = async (tenantId: string, contractRef: string, reviewId = randomUUID(), valueMinor = HIGH.toString()) => {
    await q.publish(CONSUMED_EVENTS.legalContractCleared, {
      messageId: randomUUID(), type: CONSUMED_EVENTS.legalContractCleared, tenantId, actorId: CHECKER, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { reviewId, contractRef, valueMinor },
    });
    await q.drain();
    return reviewId;
  };

  it("the legal consumer records the clearance durably, idempotently, per tenant", async () => {
    const reviewId = await clear(WITH_LEGAL, "CON-X");
    await clear(WITH_LEGAL, "CON-X", reviewId); // same review again: still one row
    const rows = await inTenant(WITH_LEGAL, (tx) => tx.select().from(contractLegalClearances).where(eq(contractLegalClearances.reviewId, reviewId)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ contractRef: "CON-X", valueMinor: HIGH.toString() });
    expect(await inTenant(NO_LEGAL, (tx) => tx.select().from(contractLegalClearances).where(eq(contractLegalClearances.reviewId, reviewId)))).toEqual([]);
  });

  it("refuses to activate a high-value contract with no clearance (409 LEGAL_CLEARANCE_REQUIRED), then activates once legal clears it", async () => {
    const c = await seed(WITH_LEGAL, HIGH);
    const refused = await activate(WITH_LEGAL, c.id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().code).toBe("LEGAL_CLEARANCE_REQUIRED");
    await q.drain();
    expect(await status(WITH_LEGAL, c.id)).toBe("approved");

    await clear(WITH_LEGAL, c.contractNo);
    const ok = await activate(WITH_LEGAL, c.id);
    expect(ok.statusCode).toBe(202);
    await q.drain();
    expect(await status(WITH_LEGAL, c.id)).toBe("active");
  });

  it("value coverage: a clearance for less than the contract value keeps activation blocked (409); one that covers it activates", async () => {
    const big = HIGH * 50n;
    const c = await seed(WITH_LEGAL, big);
    await clear(WITH_LEGAL, c.contractNo, randomUUID(), "10000000"); // a Rs 1 lakh matter
    const refused = await activate(WITH_LEGAL, c.id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().code).toBe("LEGAL_CLEARANCE_REQUIRED");
    await q.drain();
    expect(await status(WITH_LEGAL, c.id)).toBe("approved");

    await clear(WITH_LEGAL, c.contractNo, randomUUID(), big.toString());
    expect((await activate(WITH_LEGAL, c.id)).statusCode).toBe(202);
    await q.drain();
    expect(await status(WITH_LEGAL, c.id)).toBe("active");
  });

  it("a command that skips the route is still refused by the consumer (authoritative re-check), and never retried", async () => {
    const c = await seed(WITH_LEGAL, HIGH);
    await q.publish(COMMANDS.contractActivate, {
      messageId: randomUUID(), type: COMMANDS.contractActivate, tenantId: WITH_LEGAL, actorId: CHECKER, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id: c.id, tenantId: WITH_LEGAL },
    });
    await q.drain().catch(() => undefined);
    expect(await status(WITH_LEGAL, c.id)).toBe("approved");
  });

  it("a clearance for another tenant's contract number does not clear this tenant's contract", async () => {
    const c = await seed(WITH_LEGAL, HIGH);
    await clear(NO_LEGAL, c.contractNo);
    expect((await activate(WITH_LEGAL, c.id)).statusCode).toBe(409);
  });

  it("does not gate a contract below the threshold", async () => {
    const c = await seed(WITH_LEGAL, LOW);
    expect((await activate(WITH_LEGAL, c.id)).statusCode).toBe(202);
    await q.drain();
    expect(await status(WITH_LEGAL, c.id)).toBe("active");
  });

  it("does not gate a tenant without the Legal module", async () => {
    const c = await seed(NO_LEGAL, HIGH);
    expect((await activate(NO_LEGAL, c.id)).statusCode).toBe(202);
    await q.drain();
    expect(await status(NO_LEGAL, c.id)).toBe("active");
  });
});
