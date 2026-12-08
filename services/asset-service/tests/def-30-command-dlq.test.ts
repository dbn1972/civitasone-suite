/**
 * DEF-30 (real Postgres, NOBYPASSRLS app role): the asset transfer / disposal / depreciation
 * consumers used to catch + log (or captureError + return) and ack, so a failed command was
 * silently dropped after the 202. They must now dead-letter, and the caller must be able to
 * read the terminal status from _inbox.command_results (GET /v1/assets/commands/:id).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, and, sql } from "drizzle-orm";
import { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { getCommandResult } from "@civitasone/outbox";
import { db, sqlClient } from "../src/shared/db.js";
import { assetAssets, assetCategories } from "../src/modules/register/schema.js";
import { assetDepSchedules, assetDepEntries } from "../src/modules/depreciation/schema.js";
import { assetTransfers, assetDisposals, pendingDisposals } from "../src/modules/lifecycle/schema.js";
import { writeoffApprovals } from "../src/modules/verification/schema.js";
import { registerLifecycleConsumers } from "../src/modules/lifecycle/consumer.js";
import { registerDepreciationConsumers } from "../src/modules/depreciation/consumer.js";
import { COMMANDS } from "../src/topics.js";

const TENANT = "aaaaaaaa-3030-4000-8000-000000030001";
const ACTOR = "cccccccc-3030-4000-8000-000000030001";
const PERIOD = "2026-09";
const categoryId = randomUUID();

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const asTenant = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => runWithTenant(TENANT, () => db.transaction(fn)) as Promise<T>;

interface Sent { q: MemoryQueue; messageId: string }

/** Publish one command on a FRESH queue (so the same messageId can be redelivered) and wait for it to settle. */
async function send(
  type: string, payload: Record<string, unknown>, register: (q: MemoryQueue) => void, messageId = randomUUID(),
): Promise<Sent> {
  const q = new MemoryQueue({ maxAttempts: 2 });
  register(q);
  await q.start();
  await q.publish(type, {
    messageId, type, tenantId: TENANT, actorId: ACTOR, correlationId: `def30-${type}`, schemaVersion: "1.0",
    payload: { tenantId: TENANT, ...payload },
  });
  await q.drain();
  await q.stop();
  return { q, messageId };
}
const life = (q: MemoryQueue) => registerLifecycleConsumers(q);
const dep = (q: MemoryQueue) => registerDepreciationConsumers(q);

const result = (messageId: string) => asTenant((tx) => getCommandResult(tx as never, TENANT, messageId));
const processedCount = async (messageId: string): Promise<number> => {
  const rows = await asTenant((tx) => tx.execute(sql`SELECT 1 FROM _inbox.processed WHERE message_id = ${messageId}`));
  return (rows as unknown as unknown[]).length;
};

async function makeAsset(status = "active"): Promise<string> {
  const id = randomUUID();
  await asTenant((tx) => tx.insert(assetAssets).values({
    id, tenantId: TENANT, name: "DEF30 asset", code: `D30-${id.slice(0, 8)}`, categoryId, status,
    acquisitionCost: 1_200_000n, salvageValue: 0n, bookValue: 1_200_000n, accumulatedDep: 0n, acquisitionDate: "2026-01-01",
    location: "Store A", createdBy: ACTOR, updatedBy: ACTOR,
  }));
  return id;
}
const assetRow = async (id: string) => (await asTenant((tx) => tx.select().from(assetAssets).where(eq(assetAssets.id, id))))[0]!;

beforeAll(async () => {
  await asTenant((tx) => tx.insert(assetCategories).values({ id: categoryId, tenantId: TENANT, code: "D30", name: "DEF30", createdBy: ACTOR, updatedBy: ACTOR }));
});

afterAll(async () => {
  await asTenant(async (tx) => {
    await tx.delete(assetTransfers).where(eq(assetTransfers.tenantId, TENANT));
    await tx.delete(assetDisposals).where(eq(assetDisposals.tenantId, TENANT));
    await tx.delete(pendingDisposals).where(eq(pendingDisposals.tenantId, TENANT));
    await tx.delete(writeoffApprovals).where(eq(writeoffApprovals.tenantId, TENANT));
    await tx.delete(assetDepEntries).where(eq(assetDepEntries.tenantId, TENANT));
    await tx.delete(assetDepSchedules).where(eq(assetDepSchedules.tenantId, TENANT));
    await tx.delete(assetAssets).where(eq(assetAssets.tenantId, TENANT));
    await tx.delete(assetCategories).where(eq(assetCategories.id, categoryId));
  });
  await sqlClient.end();
});

describe("transfer", () => {
  const body = (assetId: string, extra: Record<string, unknown> = {}) => ({
    id: randomUUID(), assetId, fromLocation: "Store A", toLocation: "Store B", transferDate: "2026-09-01", ...extra,
  });

  it("dead-letters a transfer of a missing asset (no silent swallow) and reports 'rejected' to the caller", async () => {
    const { q, messageId } = await send(COMMANDS.assetTransfer, body(randomUUID()), life);
    expect(q.dlq).toHaveLength(1);
    expect(q.dlq[0]!.topic).toBe(COMMANDS.assetTransfer);
    expect(await result(messageId)).toMatchObject({ status: "rejected", code: "ASSET_NOT_FOUND_OR_CROSS_TENANT", retryable: false });
    expect(await processedCount(messageId)).toBe(0); // rolled back -> a legitimate redelivery can still apply
  });

  it("dead-letters a transfer refused by the domain (asset not active) with its domain code", async () => {
    const asset = await makeAsset("under_maintenance");
    const { q, messageId } = await send(COMMANDS.assetTransfer, body(asset), life);
    expect(q.dlq).toHaveLength(1);
    expect(await result(messageId)).toMatchObject({ status: "rejected", code: "ASSET_NOT_TRANSFERABLE" });
    expect((await assetRow(asset)).location).toBe("Store A");
  });

  it("retries then dead-letters an unexpected handler error and reports 'failed' (retryable)", async () => {
    const asset = await makeAsset();
    const { q, messageId } = await send(COMMANDS.assetTransfer, body(asset, { transferDate: "not-a-date" }), life);
    expect(q.dlq).toHaveLength(1);
    expect(await result(messageId)).toMatchObject({ status: "failed", retryable: true });
    expect((await assetRow(asset)).location).toBe("Store A");
    expect(await processedCount(messageId)).toBe(0);
  });

  it("a successful command applies once; redelivery of the same message does not double-apply", async () => {
    const asset = await makeAsset();
    const b = body(asset);
    const first = await send(COMMANDS.assetTransfer, b, life);
    expect(first.q.dlq).toHaveLength(0);
    expect(await result(first.messageId)).toMatchObject({ status: "succeeded", resource: { type: "asset_transfer", id: b.id } });
    expect((await assetRow(asset)).location).toBe("Store B");

    const again = await send(COMMANDS.assetTransfer, b, life, first.messageId); // broker redelivery
    expect(again.q.dlq).toHaveLength(0);
    const rows = await asTenant((tx) => tx.select().from(assetTransfers).where(and(eq(assetTransfers.tenantId, TENANT), eq(assetTransfers.assetId, asset))));
    expect(rows).toHaveLength(1);
    expect(await result(first.messageId)).toMatchObject({ status: "succeeded" });
  });
});

describe("disposal", () => {
  const body = (assetId: string) => ({
    id: randomUUID(), assetId, disposalDate: "2026-09-02", disposalMethod: "scrap", proceedsMinor: 5_000, currency: "INR",
  });
  const approve = (assetId: string) => asTenant((tx) => tx.insert(writeoffApprovals).values({
    tenantId: TENANT, assetId, requestedBy: ACTOR, status: "approved", approvedBy: randomUUID(),
  }));

  it("dead-letters a disposal without committee approval and leaves the asset untouched", async () => {
    const asset = await makeAsset();
    const { q, messageId } = await send(COMMANDS.assetDispose, body(asset), life);
    expect(q.dlq).toHaveLength(1);
    expect(await result(messageId)).toMatchObject({ status: "rejected", code: "COMMITTEE_APPROVAL_REQUIRED" });
    expect((await assetRow(asset)).status).toBe("active");
  });

  it("dead-letters a disposal of a missing asset", async () => {
    const { q, messageId } = await send(COMMANDS.assetDispose, body(randomUUID()), life);
    expect(q.dlq).toHaveLength(1);
    expect(await result(messageId)).toMatchObject({ status: "rejected", code: "ASSET_NOT_FOUND_OR_CROSS_TENANT" });
  });

  it("dead-letters a submit-for-approval refused (no approval) instead of dropping it", async () => {
    const asset = await makeAsset();
    const { q, messageId } = await send(COMMANDS.disposalSubmitApproval, body(asset), life);
    expect(q.dlq).toHaveLength(1);
    expect(await result(messageId)).toMatchObject({ status: "rejected", code: "COMMITTEE_APPROVAL_REQUIRED" });
  });

  it("an approved disposal applies once; redelivery does not double-dispose or double-post", async () => {
    const asset = await makeAsset();
    await approve(asset);
    const b = body(asset);
    const first = await send(COMMANDS.assetDispose, b, life);
    expect(first.q.dlq).toHaveLength(0);
    expect((await assetRow(asset)).status).toBe("disposed");
    expect(await result(first.messageId)).toMatchObject({ status: "succeeded" });

    const again = await send(COMMANDS.assetDispose, b, life, first.messageId);
    expect(again.q.dlq).toHaveLength(0);
    const rows = await asTenant((tx) => tx.select().from(assetDisposals).where(and(eq(assetDisposals.tenantId, TENANT), eq(assetDisposals.assetId, asset))));
    expect(rows).toHaveLength(1);
    const gl = await asTenant((tx) => tx.execute(sql`SELECT 1 FROM _outbox.messages WHERE topic = 'finance.gl.post' AND payload->>'assetId' = ${asset}`));
    expect(gl as unknown as unknown[]).toHaveLength(1);
  });
});

describe("depreciation", () => {
  it("dead-letters a schedule for a missing asset instead of captureError + silent return", async () => {
    const { q, messageId } = await send(
      COMMANDS.depSchedule, { id: randomUUID(), assetId: randomUUID(), method: "SLM", startDate: "2026-01-01" }, dep,
    );
    expect(q.dlq).toHaveLength(1);
    expect(q.dlq[0]!.topic).toBe(COMMANDS.depSchedule);
    expect(await result(messageId)).toMatchObject({ status: "rejected", code: "ASSET_NOT_FOUND" });
    expect(await processedCount(messageId)).toBe(0);
  });

  it("a schedule create applies once; redelivery does not duplicate schedule or entries", async () => {
    const asset = await makeAsset();
    const scheduleId = randomUUID();
    const payload = { id: scheduleId, assetId: asset, method: "SLM", startDate: "2026-01-01" };
    const first = await send(COMMANDS.depSchedule, payload, dep);
    expect(first.q.dlq).toHaveLength(0);
    expect(await result(first.messageId)).toMatchObject({ status: "succeeded", resource: { type: "dep_schedule", id: scheduleId } });
    const count = async () => (await asTenant((tx) => tx.select().from(assetDepEntries).where(eq(assetDepEntries.assetId, asset)))).length;
    const n = await count();
    expect(n).toBeGreaterThan(0);

    const again = await send(COMMANDS.depSchedule, payload, dep, first.messageId);
    expect(again.q.dlq).toHaveLength(0);
    expect(await count()).toBe(n);
    expect((await asTenant((tx) => tx.select().from(assetDepSchedules).where(eq(assetDepSchedules.assetId, asset))))).toHaveLength(1);
  });

  it("a depreciation run dead-letters when an entry's asset is missing, but still posts the healthy entries once", async () => {
    const good = await makeAsset();
    const orphanAsset = randomUUID();
    const mk = async (assetId: string) => {
      const schedule = randomUUID();
      const entry = randomUUID();
      await asTenant(async (tx) => {
        await tx.insert(assetDepSchedules).values({
          id: schedule, tenantId: TENANT, assetId, method: "SLM", rate: "20", usefulLifeYears: 5,
          startDate: "2026-01-01", endDate: "2031-01-01", originalCostMinor: 1_200_000n, salvageMinor: 0n, depBook: "company",
          createdBy: ACTOR, updatedBy: ACTOR,
        });
        await tx.insert(assetDepEntries).values({
          id: entry, tenantId: TENANT, assetId, scheduleId: schedule, period: PERIOD, amountMinor: 20_000n,
          bookValueAfterMinor: 1_180_000n, depBook: "company", createdBy: ACTOR, updatedBy: ACTOR,
        });
      });
      return entry;
    };
    const goodEntry = await mk(good);
    const orphanEntry = await mk(orphanAsset);
    const entryRow = async (id: string) => (await asTenant((tx) => tx.select().from(assetDepEntries).where(eq(assetDepEntries.id, id))))[0]!;

    const run = await send(COMMANDS.depRun, { period: PERIOD, depBook: "company" }, dep);
    expect(run.q.dlq).toHaveLength(1);
    expect(await result(run.messageId)).toMatchObject({ status: "rejected", code: "DEP_RUN_ENTRIES_REFUSED" });
    expect((await entryRow(goodEntry)).postedAt).not.toBeNull();
    expect((await entryRow(orphanEntry)).postedAt).toBeNull(); // not half-posted: still due, still visible
    expect((await assetRow(good)).accumulatedDep).toBe(20_000n);

    // redelivery of the same run: healthy entry is not posted twice
    const again = await send(COMMANDS.depRun, { period: PERIOD, depBook: "company" }, dep, run.messageId);
    expect(again.q.dlq).toHaveLength(1); // the orphan is still refused, loudly
    expect((await assetRow(good)).accumulatedDep).toBe(20_000n);
    const gl = await asTenant((tx) => tx.execute(sql`SELECT 1 FROM _outbox.messages WHERE topic = 'finance.gl.post' AND payload->>'assetId' = ${good}`));
    expect(gl as unknown as unknown[]).toHaveLength(1);
  });
});
