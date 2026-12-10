/**
 * VIS-06 (DB-backed): a real purge cycle removes the subject's PII from visitor _outbox.messages payloads
 * (incl. a Devanagari name — must not crash the regex match), keeps the relay envelope intact, and the
 * published `visitor.dpdp.subject_purged` hand-off row is scrubbed through the BYPASSRLS scanner pool.
 * Needs DATABASE_URL + VISITOR_SCANNER_DATABASE_URL (REL-035). Seeds + cleans its own tenant.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { db } from "../src/shared/db.js";
import { scannerDb } from "../src/shared/scanner-db.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { processPurgeCycle } from "../src/modules/dpdp/purge-worker.js";
import { visitRequests } from "../src/modules/visit-request/schema.js";
import { locations } from "../src/modules/location/schema.js";
import { EVENTS } from "../src/topics.js";

const TENANT = randomUUID();
const ACTOR = randomUUID();
const LOC = randomUUID();
const VISIT = randomUUID();
const NAME = "राम प्रसाद"; // Devanagari
const PHONE = "+919812345678";
const EMAIL = "ram.prasad@example.test";
const BH = { mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null };

const sendRowId = randomUUID();
const hostRowId = randomUUID();
const unrelatedRowId = randomUUID();

async function rowOf(id: string) {
  const [r] = await scannerDb.select().from(outboxMessages).where(eq(outboxMessages.id, id));
  return r!;
}

beforeAll(async () => {
  await runWithTenant(TENANT, () =>
    db.transaction(async (tx) => {
      await tx.insert(locations).values({ id: LOC, tenantId: TENANT, name: "Loc", businessHours: BH, createdBy: ACTOR, updatedBy: ACTOR });
      await tx.insert(visitRequests).values({
        id: VISIT, tenantId: TENANT, locationId: LOC, hostEmployeeId: ACTOR,
        visitorName: NAME, visitorPhone: PHONE, visitorEmail: EMAIL,
        erasureRequestedAt: new Date(Date.now() - 100 * 60 * 60_000), createdBy: ACTOR, updatedBy: ACTOR,
      });
    }),
  );
  const base = { tenantId: TENANT, actorId: ACTOR, correlationId: "corr-vis06", publishedAt: new Date() };
  await scannerDb.insert(outboxMessages).values([
    { id: sendRowId, topic: "notification.send", eventType: "notification.send", ...base,
      payload: { recipient: PHONE, channel: "sms", variables: { visitorName: NAME, message: `Hello ${NAME}`, visitRequestId: VISIT } } },
    { id: hostRowId, topic: "notification.send", eventType: "notification.send", ...base,
      payload: { recipient: ACTOR, visitRequestId: VISIT, visitorName: NAME, visitorEmail: EMAIL } },
    { id: unrelatedRowId, topic: "notification.send", eventType: "notification.send", ...base,
      payload: { recipient: "9000000000", visitorName: "Someone Else" } },
  ]);
});

afterAll(async () => {
  await scannerDb.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT));
});

describe("VIS-06 purge removes PII from the visitor outbox", () => {
  it("redacts payloads (Devanagari name does not abort the purge), keeps the envelope, scrubs the relayed hand-off", async () => {
    const before = await rowOf(sendRowId);
    const res = await processPurgeCycle(db, scannerDb, {});
    expect(res.purgedByTenant[TENANT]).toBe(1);

    const send = await rowOf(sendRowId);
    const host = await rowOf(hostRowId);
    const other = await rowOf(unrelatedRowId);
    for (const r of [send, host]) {
      const t = JSON.stringify(r.payload);
      expect(t).not.toContain("राम");
      expect(t).not.toContain("9812345678");
      expect(t).not.toContain(EMAIL);
    }
    expect((host.payload as Record<string, unknown>).recipient).toBe(ACTOR); // host routing survives
    expect(other.payload).toEqual({ recipient: "9000000000", visitorName: "Someone Else" });
    // relay envelope untouched
    expect(send.topic).toBe(before.topic);
    expect(send.correlationId).toBe(before.correlationId);
    expect(send.publishedAt?.getTime()).toBe(before.publishedAt?.getTime());
    expect(send.createdAt.getTime()).toBe(before.createdAt.getTime());

    // hand-off row: carries the cleartext recipients until relayed...
    const [mine] = await scannerDb.select().from(outboxMessages)
      .where(and(eq(outboxMessages.tenantId, TENANT), eq(outboxMessages.topic, EVENTS.dpdpSubjectPurged)));
    expect(mine).toBeTruthy();
    expect(JSON.stringify(mine!.payload)).toContain("9812345678");
    // ...then, once published, the next cycle scrubs it (via the BYPASSRLS scanner pool).
    await scannerDb.update(outboxMessages).set({ publishedAt: new Date() }).where(eq(outboxMessages.id, mine!.id));
    await processPurgeCycle(db, scannerDb, {});
    const scrubbed = await rowOf(mine!.id);
    expect(scrubbed.payload).toEqual({ recipientCount: 2, redacted: true });
  });
});
