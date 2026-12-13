/**
 * DEF-77 (G-06 / G-08), DB-backed against the disposable Postgres.
 *  - the per-contact frequency cap is enforced on the REAL send consumer (over-cap -> skipped, audited, no adapter call),
 *  - a provider delivery callback updates the delivery receipt + delivery status.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { MemoryQueue } from "@civitasone/queue";
import { signToken } from "@civitasone/auth";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { emailAdapter } from "../src/adapters/index.js";
import {
  registerDeliveryConsumers,
  setConsentLookupForTests,
  resetConsentLookup,
} from "../src/modules/deliveries/consumer.js";
import { getMaxPerContactPerDay } from "../src/modules/frequency-cap/index.js";
import { normalizeProviderStatus, nextDeliveryStatus } from "../src/modules/receipts/domain.js";
import { drainAllQueues } from "../../../vitest.drain";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitas_32chr";
const TENANT = "ffffffff-7777-4000-8000-0000000000f1";
const TEMPLATE = "ffffffff-7777-4000-8000-0000000000f2";
const ACTOR = "ffffffff-7777-4000-8000-0000000000f3";
const SYSTEM = "00000000-0000-0000-0000-000000000001";

async function sqlAsTenant<T>(fn: (sql: typeof sqlClient) => Promise<T> | T): Promise<T> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${TENANT}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<T>;
}

async function cleanup(): Promise<void> {
  await sqlAsTenant(async (sql) => {
    await sql`DELETE FROM deliveries.delivery_receipts WHERE tenant_id = ${TENANT}`;
    await sql`DELETE FROM deliveries.deliveries WHERE tenant_id = ${TENANT}`;
    await sql`DELETE FROM notification.contact_frequency WHERE tenant_id = ${TENANT}`;
    await sql`DELETE FROM templates.templates WHERE tenant_id = ${TENANT}`;
  });
  await sqlClient`DELETE FROM _outbox.messages WHERE tenant_id = ${TENANT}`;
}

async function send(payload: Record<string, unknown>): Promise<void> {
  const q = new MemoryQueue();
  registerDeliveryConsumers(q);
  await q.start();
  await q.publish("notification.send", {
    messageId: randomUUID(), type: "notification.send", tenantId: TENANT, actorId: SYSTEM,
    correlationId: randomUUID(), schemaVersion: "1.0", payload,
  });
  await drainAllQueues();
}

let sendSpy: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  await cleanup();
  await sqlAsTenant((sql) => sql`
    INSERT INTO templates.templates (id, tenant_id, channel, name, subject, body, created_by, updated_by)
    VALUES (${TEMPLATE}, ${TENANT}, 'email', 'Cap', 'Subject', 'Body', ${SYSTEM}, ${SYSTEM})`);
  sendSpy = vi.spyOn(emailAdapter, "send").mockResolvedValue({ ok: true });
  setConsentLookupForTests(async () => "granted");
});

afterEach(async () => {
  sendSpy.mockRestore();
  resetConsentLookup();
  await cleanup();
});

afterAll(async () => { await sqlClient.end(); });

describe("DEF-77 (G-06) — per-contact frequency cap is wired into the send path", () => {
  it("suppresses marketing sends over the daily cap, records them skipped, audits the reason, sends nothing", async () => {
    const max = getMaxPerContactPerDay();
    const contact = randomUUID();
    for (let i = 0; i < max + 2; i++) {
      await send({ templateId: TEMPLATE, recipient: "citizen@dept.gov.in", recipientId: contact, eventType: "promo.x", category: "marketing" });
    }

    const rows = await sqlAsTenant((sql) => sql`
      SELECT status FROM deliveries.deliveries WHERE tenant_id = ${TENANT} AND recipient_id = ${contact}`) as unknown as { status: string }[];
    expect(rows).toHaveLength(max + 2);
    expect(rows.filter((r) => r.status === "delivered")).toHaveLength(max);
    expect(rows.filter((r) => r.status === "skipped")).toHaveLength(2);
    expect(sendSpy).toHaveBeenCalledTimes(max); // the over-cap sends never reached the adapter

    // The counter never exceeds the cap (over-cap increments are rolled back).
    const counter = await sqlAsTenant((sql) => sql`
      SELECT count FROM notification.contact_frequency WHERE tenant_id = ${TENANT} AND contact_id = ${contact}`) as unknown as { count: number }[];
    expect(counter[0]?.count).toBe(max);

    const audit = await sqlClient`
      SELECT payload FROM _outbox.messages WHERE tenant_id = ${TENANT} AND topic = 'audit.event.record'` as unknown as { payload: { reason?: string; outcome?: string } }[];
    const capped = audit.filter((a) => a.payload?.reason === "frequency_capped");
    expect(capped).toHaveLength(2);
    expect(capped[0]?.payload.outcome).toBe("skipped");
  });

  it("caps per contact: another contact is unaffected", async () => {
    const max = getMaxPerContactPerDay();
    const a = randomUUID();
    const b = randomUUID();
    for (let i = 0; i < max + 1; i++) {
      await send({ templateId: TEMPLATE, recipient: "a@dept.gov.in", recipientId: a, eventType: "promo.x", category: "marketing" });
    }
    await send({ templateId: TEMPLATE, recipient: "b@dept.gov.in", recipientId: b, eventType: "promo.x", category: "marketing" });
    const rows = await sqlAsTenant((sql) => sql`
      SELECT status FROM deliveries.deliveries WHERE tenant_id = ${TENANT} AND recipient_id = ${b}`) as unknown as { status: string }[];
    expect(rows[0]?.status).toBe("delivered");
  });

  it("never throttles transactional sends (OTPs, approvals) with the marketing cap", async () => {
    const max = getMaxPerContactPerDay();
    const contact = randomUUID();
    for (let i = 0; i < max + 3; i++) {
      await send({ templateId: TEMPLATE, recipient: "citizen@dept.gov.in", recipientId: contact, eventType: "approval.requested" });
    }
    const rows = await sqlAsTenant((sql) => sql`
      SELECT status FROM deliveries.deliveries WHERE tenant_id = ${TENANT} AND recipient_id = ${contact}`) as unknown as { status: string }[];
    expect(rows.every((r) => r.status === "delivered")).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(max + 3);
  });
});

describe("DEF-77 (G-08) — receipt domain", () => {
  it("normalises provider vocabularies", () => {
    expect(normalizeProviderStatus("Delivered")).toBe("delivered");
    expect(normalizeProviderStatus("undelivered")).toBe("failed");
    expect(normalizeProviderStatus("READ")).toBe("read");
    expect(normalizeProviderStatus("queued")).toBe("sent");
    expect(normalizeProviderStatus("???")).toBeNull();
  });

  it("never downgrades; failed overrides accepted/delivered but not read; terminal statuses untouched", () => {
    expect(nextDeliveryStatus("delivered", "sent")).toBeNull();
    expect(nextDeliveryStatus("delivered", "delivered")).toBeNull();
    expect(nextDeliveryStatus("delivered", "read")).toBe("read");
    expect(nextDeliveryStatus("delivered", "failed")).toBe("failed");
    expect(nextDeliveryStatus("read", "failed")).toBeNull();
    expect(nextDeliveryStatus("failed", "delivered")).toBeNull();
    expect(nextDeliveryStatus("skipped", "delivered")).toBeNull();
  });
});

describe("DEF-77 (G-08) — provider callbacks update the delivery receipt", () => {
  const token = (roles = ["notification_admin"]) => signToken({ sub: ACTOR, tid: TENANT, roles, sid: "sess-rcpt" }, SECRET);
  let deliveryId: string;

  beforeEach(async () => {
    deliveryId = randomUUID();
    await sqlAsTenant((sql) => sql`
      INSERT INTO deliveries.deliveries (id, tenant_id, template_id, recipient, channel, status, created_by, updated_by, version)
      VALUES (${deliveryId}, ${TENANT}, ${TEMPLATE}, 'x@dept.gov.in', 'sms', 'delivered', ${ACTOR}, ${ACTOR}, 1)`);
  });

  async function post(body: Record<string, unknown>, auth: string | null = token()) {
    const app = await buildApp();
    const res = await app.inject({
      method: "POST", url: "/v1/notification/receipts", payload: body,
      headers: auth ? { authorization: `Bearer ${auth}` } : {},
    });
    await app.close();
    return res;
  }
  const status = async () => (await sqlAsTenant((sql) => sql`SELECT status, error, provider_message_id FROM deliveries.deliveries WHERE id = ${deliveryId}`))[0] as
    { status: string; error: string | null; provider_message_id: string | null };

  it("an `undelivered` callback flips a provider-accepted delivery to failed and stores the receipt", async () => {
    const res = await post({ provider: "twilio", providerStatus: "undelivered", deliveryId, providerMessageId: "SM123", errorCode: "30003" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ result: "applied", status: "failed" });

    const d = await status();
    expect(d.status).toBe("failed");
    expect(d.error).toBe("30003");
    expect(d.provider_message_id).toBe("SM123");

    const receipts = await sqlAsTenant((sql) => sql`SELECT provider, status, provider_status, error_code FROM deliveries.delivery_receipts WHERE delivery_id = ${deliveryId}`);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ provider: "twilio", status: "failed", provider_status: "undelivered", error_code: "30003" });
  });

  it("a `read` callback upgrades delivered -> read; a late `sent` does not downgrade; replays are idempotent", async () => {
    const at = "2026-12-12T10:00:00.000Z";
    const r1 = await post({ provider: "meta", providerStatus: "read", deliveryId, occurredAt: at });
    expect(r1.json()).toMatchObject({ result: "applied", status: "read" });
    const replay = await post({ provider: "meta", providerStatus: "read", deliveryId, occurredAt: at });
    expect(replay.json()).toMatchObject({ result: "duplicate" });
    const late = await post({ provider: "meta", providerStatus: "sent", deliveryId, occurredAt: "2026-12-12T09:00:00.000Z" });
    expect(late.json()).toMatchObject({ result: "recorded", status: "read" });
    expect((await status()).status).toBe("read");
    const receipts = await sqlAsTenant((sql) => sql`SELECT 1 FROM deliveries.delivery_receipts WHERE delivery_id = ${deliveryId}`);
    expect(receipts).toHaveLength(2);
  });

  it("replays are idempotent even when the relay omits occurredAt (dedupe on delivery + provider status + message id)", async () => {
    const body = { provider: "twilio", providerStatus: "read", deliveryId, providerMessageId: "SM555" };
    const r1 = await post(body);
    expect(r1.json()).toMatchObject({ result: "applied", status: "read" });
    const replay = await post(body);
    expect(replay.json()).toMatchObject({ result: "duplicate" });
    const receipts = await sqlAsTenant((sql) => sql`SELECT 1 FROM deliveries.delivery_receipts WHERE delivery_id = ${deliveryId}`);
    expect(receipts).toHaveLength(1);
  });

  it("resolves the delivery by providerMessageId once a receipt has supplied it", async () => {
    await post({ provider: "twilio", providerStatus: "sent", deliveryId, providerMessageId: "SM777" });
    const res = await post({ provider: "twilio", providerStatus: "undelivered", providerMessageId: "SM777" });
    expect(res.statusCode).toBe(200);
    expect((await status()).status).toBe("failed");
  });

  it("rejects: unauthenticated (401), wrong role (403), unknown delivery (404), unknown status (422), missing key (400)", async () => {
    expect((await post({ provider: "twilio", providerStatus: "delivered", deliveryId }, null)).statusCode).toBe(401);
    expect((await post({ provider: "twilio", providerStatus: "delivered", deliveryId }, token(["viewer"]))).statusCode).toBe(403);
    expect((await post({ provider: "twilio", providerStatus: "delivered", deliveryId: randomUUID() })).statusCode).toBe(404);
    expect((await post({ provider: "twilio", providerStatus: "wibble", deliveryId })).statusCode).toBe(422);
    expect((await post({ provider: "twilio", providerStatus: "delivered" })).statusCode).toBe(400);
  });

  it("is tenant-isolated: another tenant's delivery id is not found", async () => {
    const other = signToken({ sub: ACTOR, tid: "ffffffff-7777-4000-8000-0000000000f9", roles: ["notification_admin"], sid: "s" }, SECRET);
    expect((await post({ provider: "twilio", providerStatus: "failed", deliveryId }, other)).statusCode).toBe(404);
    expect((await status()).status).toBe("delivered");
  });
});
