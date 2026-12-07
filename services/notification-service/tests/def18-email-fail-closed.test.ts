/**
 * DEF-18 — the email stub must fail closed (parity with SMS/push), end-to-end
 * through the REAL send consumer: with no real email adapter configured a send
 * is never "delivered", never quota-counted and never emits the billing
 * usage event. With a (memory) SMTP transport it is delivered, quota-counted
 * and billed exactly as before.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { MemoryQueue } from "@civitasone/queue";
import { sqlClient } from "../src/shared/db.js";
import { setEmailTransportForTests, MemoryEmailTransport } from "../src/adapters/index.js";
import { registerDeliveryConsumers } from "../src/modules/deliveries/consumer.js";
import { drainAllQueues } from "../../../vitest.drain";

const TENANT = "cccccccc-8888-4000-8000-0000000000d1";
const TEMPLATE = "cccccccc-8888-4000-8000-0000000000d2";
const SYSTEM = "00000000-0000-0000-0000-000000000001";
const envBackup = { ...process.env };

async function sqlAsTenant<T>(fn: (sql: typeof sqlClient) => Promise<T> | T): Promise<T> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${TENANT}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<T>;
}

async function cleanup(): Promise<void> {
  await sqlAsTenant(async (sql) => {
    await sql`DELETE FROM deliveries.deliveries WHERE tenant_id = ${TENANT}`;
    await sql`DELETE FROM channels.channel_quotas WHERE tenant_id = ${TENANT}`;
    await sql`DELETE FROM templates.templates WHERE tenant_id = ${TENANT}`;
  });
  await sqlClient`DELETE FROM _outbox.messages WHERE tenant_id = ${TENANT}`;
}

async function sendEmail(recipientId: string): Promise<void> {
  const q = new MemoryQueue();
  registerDeliveryConsumers(q);
  await q.start();
  await q.publish("notification.send", {
    messageId: randomUUID(), type: "notification.send", tenantId: TENANT, actorId: SYSTEM,
    correlationId: randomUUID(), schemaVersion: "1.0",
    payload: { templateId: TEMPLATE, recipient: "officer@dept.gov.in", recipientId, eventType: "def18.email" },
  });
  await drainAllQueues();
}

async function observe(recipientId: string) {
  const deliveries = await sqlAsTenant((sql) => sql`
    SELECT status, channel FROM deliveries.deliveries
    WHERE tenant_id = ${TENANT} AND recipient_id = ${recipientId}`) as unknown as { status: string; channel: string }[];
  const quota = await sqlAsTenant((sql) => sql`
    SELECT used FROM channels.channel_quotas WHERE tenant_id = ${TENANT}`) as unknown as { used: string }[];
  const usage = await sqlClient`
    SELECT 1 FROM _outbox.messages WHERE tenant_id = ${TENANT} AND topic = 'notification.channel.usage'`;
  return { deliveries, quota, usage };
}

beforeEach(async () => {
  await cleanup();
  await sqlAsTenant(async (sql) => {
    await sql`
      INSERT INTO templates.templates (id, tenant_id, channel, name, subject, body, created_by, updated_by)
      VALUES (${TEMPLATE}, ${TENANT}, 'email', 'Def18', 'Subject', 'Body', ${SYSTEM}, ${SYSTEM})`;
    await sql`
      INSERT INTO channels.channel_quotas (id, tenant_id, channel, monthly_limit, used, period_start, period_end, created_by, updated_by)
      VALUES (${randomUUID()}, ${TENANT}, 'email', 1000, 0, '2000-01-01', '2999-12-31', ${SYSTEM}, ${SYSTEM})`;
  });
});
afterEach(async () => {
  process.env = { ...envBackup };
  setEmailTransportForTests(null);
  await cleanup();
});
afterAll(async () => { await sqlClient.end(); });

describe("DEF-18 email fails closed when no real adapter is configured", () => {
  it("stub driver: NOT delivered, NOT quota-counted, NO billing usage event", async () => {
    process.env.NOTIFICATION_EMAIL_DRIVER = "stub";
    const transport = new MemoryEmailTransport();
    setEmailTransportForTests(transport);
    const recipientId = randomUUID();
    await sendEmail(recipientId);
    const { deliveries, quota, usage } = await observe(recipientId);
    expect(deliveries.some((d) => d.status === "delivered")).toBe(false);
    expect(deliveries[0]?.status).toMatch(/^(queued|failed)$/);
    expect(Number(quota[0]?.used)).toBe(0);
    expect(usage).toHaveLength(0);
    expect(transport.sent).toHaveLength(0);
  });

  it("real (mocked) SMTP transport: delivered, quota-counted, billed", async () => {
    process.env.NOTIFICATION_EMAIL_DRIVER = "smtp";
    process.env.SMTP_HOST = "localhost";
    process.env.SMTP_FROM = "noreply@civitasone.local";
    const transport = new MemoryEmailTransport();
    setEmailTransportForTests(transport);
    const recipientId = randomUUID();
    await sendEmail(recipientId);
    const { deliveries, quota, usage } = await observe(recipientId);
    expect(deliveries[0]?.status).toBe("delivered");
    expect(Number(quota[0]?.used)).toBe(1);
    expect(usage).toHaveLength(1);
    expect(transport.sent).toHaveLength(1);
  });
});
