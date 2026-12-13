/**
 * DEF-41 (DPDP): message content sealed at rest + retention purge. DB-backed (disposable Postgres), dedicated tenant.
 *
 * Proves: (1) content columns hold an enc:v2 envelope and NO plaintext, (2) legacy plaintext rows still read back,
 * (3) the retention sweep scrubs aged rows (recipient + content) and leaves fresh / still-pending rows alone.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { notificationDeliveries } from "../src/modules/deliveries/schema.js";
import { heldNotifications } from "../src/modules/dnd/schema.js";
import { inAppMessages } from "../src/modules/push/schema.js";
import { notifications as streamNotifications } from "../src/modules/stream/schema.js";
import { sealJson, unsealJson, isEncrypted } from "../src/shared/pii-crypto.js";
import { purgeExpired, getRetentionDays, DEFAULT_RETENTION_DAYS } from "../src/modules/retention/purge.js";

const TENANT = "dddddddd-4141-4000-8000-0000000000a1";
const TEMPLATE = "dddddddd-4141-4000-8000-0000000000a2";
const ACTOR = "dddddddd-4141-4000-8000-0000000000a3";
const USER = "dddddddd-4141-4000-8000-0000000000a4";
const SECRET_BODY = "Your OTP for the passport appointment of Ms Asha Kumari is 482913";
const SECRET_SUBJECT = "Confidential: appointment for Asha Kumari";
const RECIPIENT = "asha.kumari@example.gov.in";

/** RLS is FORCED and the service role is NOBYPASSRLS: every drizzle statement runs in a tenant-GUC transaction. */
const asT = <T>(fn: (tx: any) => Promise<T>): Promise<T> => runWithTenant(TENANT, () => db.transaction(fn)); // eslint-disable-line @typescript-eslint/no-explicit-any

async function sqlAsTenant<T>(fn: (sql: typeof sqlClient) => Promise<T> | T): Promise<T> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${TENANT}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<T>;
}

async function cleanup(): Promise<void> {
  await sqlAsTenant(async (sql) => {
    await sql`DELETE FROM deliveries.deliveries WHERE tenant_id = ${TENANT}`;
    await sql`DELETE FROM dnd.held_notifications WHERE tenant_id = ${TENANT}`;
    await sql`DELETE FROM push.in_app_messages WHERE tenant_id = ${TENANT}`;
    await sql`DELETE FROM stream.notifications WHERE tenant_id = ${TENANT}`;
  });
}

async function insertDelivery(status: string, retryPayload: Record<string, unknown> | null): Promise<string> {
  const id = randomUUID();
  await asT((tx) => tx.insert(notificationDeliveries).values({
    id, tenantId: TENANT, templateId: TEMPLATE, recipient: RECIPIENT, recipientHash: "h".repeat(64),
    channel: "email", status, retryPayload, createdBy: ACTOR, updatedBy: ACTOR, version: 1,
  } as typeof notificationDeliveries.$inferInsert));
  return id;
}

async function backdate(table: string, id: string, days: number, col = "created_at"): Promise<void> {
  await sqlAsTenant((sql) => sql.unsafe(
    `UPDATE ${table} SET ${col} = now() - interval '${days} days' WHERE id = $1`, [id]));
}

beforeEach(cleanup);
afterEach(cleanup);
afterAll(async () => { await sqlClient.end(); });

describe("DEF-41 — message content is sealed at rest", () => {
  it("deliveries.retry_payload is an enc:v2 envelope with no plaintext, and reads back transparently", async () => {
    const id = await insertDelivery("queued", { subject: SECRET_SUBJECT, body: SECRET_BODY, variables: { name: "Asha Kumari" } });

    const raw = await sqlAsTenant((sql) => sql`SELECT retry_payload::text AS t FROM deliveries.deliveries WHERE id = ${id}`);
    const stored = String((raw[0] as { t: string }).t);
    expect(stored).toContain("enc:v2:");
    expect(stored).not.toContain("482913");
    expect(stored).not.toContain("Asha");
    expect(stored).not.toContain("Confidential");

    const rows = await asT((tx) => tx.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id)));
    expect(rows[0]?.retryPayload).toEqual({ subject: SECRET_SUBJECT, body: SECRET_BODY, variables: { name: "Asha Kumari" } });
  });

  it("legacy plaintext retry_payload (written before sealing) still reads back", async () => {
    const id = randomUUID();
    await sqlAsTenant((sql) => sql`
      INSERT INTO deliveries.deliveries (id, tenant_id, template_id, recipient, channel, status, retry_payload, created_by, updated_by, version)
      VALUES (${id}, ${TENANT}, ${TEMPLATE}, ${RECIPIENT}, 'email', 'queued',
              ${sql.json({ body: "legacy plaintext body", subject: "legacy" })}, ${ACTOR}, ${ACTOR}, 1)`);
    const rows = await asT((tx) => tx.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id)));
    expect(rows[0]?.retryPayload).toEqual({ body: "legacy plaintext body", subject: "legacy" });
  });

  it("jsonb seal helper round-trips and accepts every legacy shape", () => {
    const sealed = sealJson({ a: 7 });
    expect(isEncrypted(JSON.parse(sealed) as string)).toBe(true);
    expect(unsealJson(sealed)).toEqual({ a: 7 });             // JSON-text scalar (driver without jsonb parsing)
    expect(unsealJson(JSON.parse(sealed))).toEqual({ a: 7 }); // bare envelope (parsed scalar)
    expect(unsealJson({ a: 1 })).toEqual({ a: 1 });           // legacy parsed object
    expect(unsealJson('{"a":2}')).toEqual({ a: 2 });          // legacy raw JSON text
  });

  it("dnd.held_notifications.delivery_payload is sealed and still readable by the release sweeper's reader", async () => {
    const id = randomUUID();
    await asT((tx) => tx.insert(heldNotifications).values({
      id, tenantId: TENANT, userId: USER, deliveryPayload: { body: SECRET_BODY, deliveryId: randomUUID() },
      holdUntil: new Date(Date.now() + 3_600_000), status: "held",
    }));
    const raw = await sqlAsTenant((sql) => sql`SELECT delivery_payload::text AS t FROM dnd.held_notifications WHERE id = ${id}`);
    const stored = String((raw[0] as { t: string }).t);
    expect(stored).toContain("enc:v2:");
    expect(stored).not.toContain("482913");
    const rows = await asT((tx) => tx.select().from(heldNotifications).where(eq(heldNotifications.id, id)));
    expect((rows[0]?.deliveryPayload as { body: string }).body).toBe(SECRET_BODY);
  });

  it("push.in_app_messages.body is enc:v2 at rest; a legacy plaintext body reads back", async () => {
    const id = randomUUID();
    await asT((tx) => tx.insert(inAppMessages).values({
      id, tenantId: TENANT, userId: USER, title: "Notice", body: SECRET_BODY, createdBy: ACTOR, updatedBy: ACTOR,
    }));
    const raw = await sqlAsTenant((sql) => sql`SELECT body FROM push.in_app_messages WHERE id = ${id}`);
    const stored = String((raw[0] as { body: string }).body);
    expect(stored.startsWith("enc:v2:")).toBe(true);
    expect(stored).not.toContain("482913");

    const legacy = randomUUID();
    await sqlAsTenant((sql) => sql`
      INSERT INTO push.in_app_messages (id, tenant_id, user_id, title, body, created_by, updated_by)
      VALUES (${legacy}, ${TENANT}, ${USER}, 'Old', 'legacy plaintext in-app body', ${ACTOR}, ${ACTOR})`);
    const rows = await asT((tx) => tx.select().from(inAppMessages).where(eq(inAppMessages.id, legacy)));
    expect(rows[0]?.body).toBe("legacy plaintext in-app body");
  });

  it("stream.notifications.body is enc:v2 at the RAW row (no plaintext) and reads back transparently", async () => {
    const id = randomUUID();
    await asT((tx) => tx.insert(streamNotifications).values({
      id, tenantId: TENANT, userId: USER, type: "info", title: "Notice", body: SECRET_BODY, createdBy: ACTOR,
    }));
    const raw = await sqlAsTenant((sql) => sql`SELECT body FROM stream.notifications WHERE id = ${id}`);
    const stored = String((raw[0] as { body: string }).body);
    expect(stored.startsWith("enc:v2:")).toBe(true);
    expect(stored).not.toContain("482913");
    expect(stored).not.toContain("Asha");

    const rows = await asT((tx) => tx.select().from(streamNotifications).where(eq(streamNotifications.id, id)));
    expect(rows[0]?.body).toBe(SECRET_BODY);
  });
});

describe("DEF-41 — retention purge", () => {
  it("defaults to 90 days and honours NOTIFICATION_RETENTION_DAYS", () => {
    expect(getRetentionDays({} as NodeJS.ProcessEnv)).toBe(DEFAULT_RETENTION_DAYS);
    expect(getRetentionDays({ NOTIFICATION_RETENTION_DAYS: "30" } as unknown as NodeJS.ProcessEnv)).toBe(30);
    expect(getRetentionDays({ NOTIFICATION_RETENTION_DAYS: "abc" } as unknown as NodeJS.ProcessEnv)).toBe(DEFAULT_RETENTION_DAYS);
    expect(getRetentionDays({ NOTIFICATION_RETENTION_DAYS: "0" } as unknown as NodeJS.ProcessEnv)).toBe(DEFAULT_RETENTION_DAYS);
  });

  it("scrubs aged deliveries (recipient + content) and leaves fresh and still-queued rows alone", async () => {
    const aged = await insertDelivery("delivered", { body: SECRET_BODY });
    const agedQueued = await insertDelivery("queued", { body: SECRET_BODY });
    const fresh = await insertDelivery("delivered", { body: SECRET_BODY });
    await backdate("deliveries.deliveries", aged, 100);
    await backdate("deliveries.deliveries", agedQueued, 100);

    const out = await purgeExpired({ retentionDays: 30 });
    expect(out.deliveries).toBeGreaterThanOrEqual(1);

    const get = async (id: string) => (await asT((tx) =>
      tx.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id))))[0]!;

    const a = await get(aged);
    expect(a.recipient).toBe("[PURGED]");
    expect(a.recipientHash).toBeNull();
    expect(a.retryPayload).toBeNull();
    expect(a.purgedAt).toBeInstanceOf(Date);
    expect(a.status).toBe("delivered"); // operational record kept

    // Nothing of the original survives in the raw row.
    const raw = await sqlAsTenant((sql) => sql`SELECT recipient, retry_payload::text AS rp FROM deliveries.deliveries WHERE id = ${aged}`);
    const r = raw[0] as { recipient: string; rp: string | null };
    expect(r.recipient).toBe("[PURGED]");
    expect(r.rp).toBeNull();

    const q = await get(agedQueued); // still pending work: must not be scrubbed
    expect(q.recipient).toBe(RECIPIENT);
    expect(q.purgedAt).toBeNull();
    expect((q.retryPayload as { body: string }).body).toBe(SECRET_BODY);

    const f = await get(fresh);
    expect(f.recipient).toBe(RECIPIENT);
    expect(f.purgedAt).toBeNull();

    // Idempotent: a second sweep finds nothing more to do for this tenant's aged rows.
    const again = await purgeExpired({ retentionDays: 30 });
    expect(again.deliveries).toBe(0);
  });

  it("scrubs aged in-app bodies and released DND payloads, but not live held notifications", async () => {
    const oldMsg = randomUUID();
    const newMsg = randomUUID();
    for (const id of [oldMsg, newMsg]) {
      await asT((tx) => tx.insert(inAppMessages).values({
        id, tenantId: TENANT, userId: USER, title: "Notice", body: SECRET_BODY, createdBy: ACTOR, updatedBy: ACTOR,
      }));
    }
    await backdate("push.in_app_messages", oldMsg, 100);

    const releasedOld = randomUUID();
    const heldLive = randomUUID();
    await asT((tx) => tx.insert(heldNotifications).values([
      { id: releasedOld, tenantId: TENANT, userId: USER, deliveryPayload: { body: SECRET_BODY }, holdUntil: new Date(), status: "released" },
      { id: heldLive, tenantId: TENANT, userId: USER, deliveryPayload: { body: SECRET_BODY }, holdUntil: new Date(Date.now() + 3_600_000), status: "held" },
    ]));
    await backdate("dnd.held_notifications", releasedOld, 100, "updated_at");
    await backdate("dnd.held_notifications", heldLive, 100, "updated_at");

    const out = await purgeExpired({ retentionDays: 30 });
    expect(out.inAppMessages).toBeGreaterThanOrEqual(1);
    expect(out.heldNotifications).toBeGreaterThanOrEqual(1);

    const body = async (id: string) => (await asT((tx) => tx.select().from(inAppMessages).where(eq(inAppMessages.id, id))))[0]!.body;
    expect(await body(oldMsg)).toBe("[PURGED]");
    expect(await body(newMsg)).toBe(SECRET_BODY);

    const held = async (id: string) => (await asT((tx) => tx.select().from(heldNotifications).where(eq(heldNotifications.id, id))))[0]!.deliveryPayload;
    expect(await held(releasedOld)).toEqual({});
    expect(((await held(heldLive)) as { body: string }).body).toBe(SECRET_BODY);
  });
});
