/**
 * VIS-06 (DB-backed): new deliveries are stored sealed; the DPDP subject_purged consumer scrubs them.
 * Needs DATABASE_URL (REL-035: no silent fallback to a shared dev DB). Seeds + cleans its own tenant.
 */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { runWithTenant } from "@civitasone/db";
import { decryptPii } from "../src/shared/pii-crypto.js";
import { MemoryQueue } from "@civitasone/queue";
import { db, sqlClient } from "../src/shared/db.js";
import * as repo from "../src/modules/deliveries/repo.js";
import { registerDpdpErasureConsumers, RECIPIENT_PURGED } from "../src/modules/dpdp/consumer.js";
import { CONSUMED_EVENTS } from "../src/topics.js";

const TENANT = randomUUID();
const ACTOR = randomUUID();
const TEMPLATE = randomUUID();
const PHONE = "+91 98765 43210";
const OTHER = "9123456780";

async function raw<T>(fn: (sql: typeof sqlClient) => Promise<T> | T): Promise<T> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${TENANT}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<T>;
}

async function insert(id: string, recipient: string, status = "delivered") {
  await runWithTenant(TENANT, () =>
    db.transaction((tx) =>
      repo.insertDelivery(tx, { id, tenantId: TENANT, templateId: TEMPLATE, recipient, channel: "sms", status, createdBy: ACTOR, updatedBy: ACTOR, version: 1 }),
    ),
  );
}

describe("VIS-06 deliveries.recipient sealed + erased", () => {
  afterAll(async () => { await raw((sql) => sql`DELETE FROM deliveries.deliveries WHERE tenant_id = ${TENANT}`); });

  it("stores new recipients sealed (no cleartext phone at rest) with a blind index", async () => {
    const id = randomUUID();
    await insert(id, PHONE);
    const [row] = await raw((sql) => sql`SELECT recipient, recipient_hash FROM deliveries.deliveries WHERE id = ${id}`);
    expect(String(row.recipient).startsWith("enc:v2:")).toBe(true);
    expect(String(row.recipient)).not.toContain("98765");
    expect(row.recipient_hash).toBeTruthy();
  });

  it("subject_purged scrubs the purged subject's deliveries (any phone format) and leaves others", async () => {
    const mine = randomUUID(), mineQueued = randomUUID(), other = randomUUID();
    await insert(mine, "9876543210");
    await insert(mineQueued, "+919876543210", "queued");
    await insert(other, OTHER);

    const queue = new MemoryQueue();
    registerDpdpErasureConsumers(queue);
    await queue.start();
    await queue.publish(CONSUMED_EVENTS.visitorDpdpSubjectPurged, {
      messageId: randomUUID(), type: CONSUMED_EVENTS.visitorDpdpSubjectPurged, tenantId: TENANT, actorId: ACTOR,
      correlationId: "corr-vis06", schemaVersion: "1.0", payload: { recipients: [PHONE] },
    });
    await queue.drain();

    const rows = await raw((sql) => sql`SELECT id, recipient, recipient_hash, status FROM deliveries.deliveries WHERE tenant_id = ${TENANT}`);
    const by = Object.fromEntries(rows.map((r) => [r.id as string, r]));
    expect(decryptPii(by[mine].recipient as string)).toBe(RECIPIENT_PURGED); // sentinel is itself sealed on write
    expect(by[mine].recipient_hash).toBeNull();
    expect(by[mine].status).toBe("delivered");
    expect(decryptPii(by[mineQueued].recipient as string)).toBe(RECIPIENT_PURGED);
    expect(by[mineQueued].status).toBe("skipped"); // retry sweeper must not send to a purged address
    expect(String(by[other].recipient).startsWith("enc:v2:")).toBe(true);
    expect(rows.some((r) => String(r.recipient).includes("98765") || (r.recipient_hash == null && r.id === other))).toBe(false);
  });
});
