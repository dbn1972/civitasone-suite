/**
 * DEF-31 (real Postgres, NOBYPASSRLS app role): workflow rejects an asset_disposal task and dispatches
 * asset.dispose.reject. The staged pending disposal must be cancelled (never approvable/effectable afterwards),
 * audited with the reason, idempotent, and tenant-guarded.
 */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { pendingDisposals } from "../src/modules/enterprise/repo.js";
import { registerEnterpriseConsumers } from "../src/modules/enterprise/consumer.js";
import { CONSUMED } from "../src/topics.js";

const TENANT = "aaaaaaaa-3131-4000-8000-000000031001";
const OTHER = "aaaaaaaa-3131-4000-8000-000000031002";
const ACTOR = "cccccccc-3131-4000-8000-000000031001";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const asTenant = <T>(t: string, fn: (tx: Tx) => Promise<T>): Promise<T> => runWithTenant(t, () => db.transaction(fn)) as Promise<T>;

async function stage(status = "pending"): Promise<string> {
  const id = randomUUID();
  await asTenant(TENANT, (tx) => tx.insert(pendingDisposals).values({
    id, tenantId: TENANT, assetId: randomUUID(), disposalDate: "2026-09-01", disposalMethod: "scrap",
    proceedsMinor: 0n, currency: "INR", workflowStatus: status, createdBy: ACTOR,
  }));
  return id;
}
const statusOf = async (id: string) => (await asTenant(TENANT, (tx) => tx.select().from(pendingDisposals).where(eq(pendingDisposals.id, id))))[0]?.workflowStatus;
const audits = async (assetId: string) => (await asTenant(TENANT, (tx) => tx.execute(sql`
  SELECT payload FROM _outbox.messages WHERE tenant_id = ${TENANT} AND topic = 'audit.event.record'
  AND payload->>'resourceId' = ${assetId} AND payload->>'action' = 'workflow_dispose_reject'`))) as unknown as unknown[];

async function reject(payload: Record<string, unknown>, tenantId = TENANT, messageId = randomUUID()): Promise<void> {
  const q = new MemoryQueue({ maxAttempts: 1 });
  registerEnterpriseConsumers(q);
  await q.start();
  await q.publish(CONSUMED.assetDisposeRejected, {
    messageId, type: CONSUMED.assetDisposeRejected, tenantId, actorId: ACTOR, correlationId: "def31", schemaVersion: "1.0", payload,
  });
  await q.drain();
  await q.stop();
}

afterAll(async () => {
  await asTenant(TENANT, async (tx) => { await tx.delete(pendingDisposals).where(eq(pendingDisposals.tenantId, TENANT)); });
  await sqlClient.end();
});

describe("asset.dispose.reject (DEF-31)", () => {
  it("cancels the staged disposal and audits the reason", async () => {
    const id = await stage();
    const assetId = (await asTenant(TENANT, (tx) => tx.select().from(pendingDisposals).where(eq(pendingDisposals.id, id))))[0]!.assetId;
    await reject({ pendingId: id, tenantId: TENANT, rejectedBy: ACTOR, reason: "not condemned" });
    expect(await statusOf(id)).toBe("cancelled");
    expect(await audits(assetId)).toHaveLength(1);
  });

  it("is idempotent and never touches an already completed disposal", async () => {
    const done = await stage("completed");
    await reject({ pendingId: done, tenantId: TENANT, rejectedBy: ACTOR, reason: "late" });
    expect(await statusOf(done)).toBe("completed");
    const id = await stage();
    await reject({ pendingId: id, tenantId: TENANT, rejectedBy: ACTOR, reason: "x" });
    await reject({ pendingId: id, tenantId: TENANT, rejectedBy: ACTOR, reason: "x" });
    expect(await statusOf(id)).toBe("cancelled");
  });

  it("ignores a payload naming a different tenant than the envelope", async () => {
    const id = await stage();
    await reject({ pendingId: id, tenantId: OTHER, rejectedBy: ACTOR, reason: "x" });
    expect(await statusOf(id)).toBe("pending");
  });

  it("an unknown pending id is a no-op", async () => {
    await expect(reject({ pendingId: randomUUID(), tenantId: TENANT, rejectedBy: ACTOR, reason: "x" })).resolves.toBeUndefined();
  });
});
