/**
 * DEF-01 (Critical, DPDP): erasure-by-phone must actually find and stamp the rows.
 *
 * visit_requests.visitor_phone is random-IV ciphertext, so the old `eq(visitorPhone, <plaintext>)`
 * matched 0 rows while the consumer still sent the "erasure accepted" SMS. Matching now uses the
 * keyed blind index in visitor_phone_lookup. Driven end to end against a real DB: route (202) ->
 * memory queue -> real consumer -> real outbox rows.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { signToken } from "@civitasone/auth";
import { db, scopedRead } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { buildApp } from "../src/app.js";
import { registerDpdpConsumers } from "../src/modules/dpdp/consumer.js";
import { backfillPhoneLookup } from "../src/modules/dpdp/phone-lookup-backfill.js";
import { canonicalPhone, phoneLookup } from "../src/modules/visit-request/phone-lookup.js";
import { visitRequests } from "../src/modules/visit-request/schema.js";
import { locations } from "../src/modules/location/schema.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const BH = { mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null } as const;
const TENANT = randomUUID();
const OTHER_TENANT = randomUUID();
const ACTOR = randomUUID();
const LOC = randomUUID();
const OTHER_LOC = randomUUID();
const PHONE = "+919811100001";
const LEGACY_PHONE = "9811100002";
const OTHER_TENANT_PHONE = "+919811100003";
const ids = { fresh: randomUUID(), legacy: randomUUID(), otherTenant: randomUUID(), bystander: randomUUID() };

function auth(tid = TENANT) {
  return { authorization: `Bearer ${signToken({ sub: ACTOR, tid, roles: ["dpo"], sid: "s" } as never, SECRET, 3600)}` };
}
async function insertRow(tenant: string, loc: string, id: string, phone: string, withLookup: boolean) {
  await runWithTenant(tenant, () => db.transaction((tx) => tx.insert(visitRequests).values({
    id, tenantId: tenant, locationId: loc, hostEmployeeId: ACTOR, status: "approved",
    visitorName: `name-${id}`, visitorPhone: phone,
    ...(withLookup ? { visitorPhoneLookup: phoneLookup(phone) } : {}),
    createdBy: ACTOR, updatedBy: ACTOR,
  })));
}
async function row(tenant: string, id: string) {
  const r = await runWithTenant(tenant, () => scopedRead((tx) => tx.select().from(visitRequests).where(eq(visitRequests.id, id))));
  return r[0]!;
}
async function outboxFor(tenant: string, corr: string) {
  return runWithTenant(tenant, () => scopedRead((tx) => tx.select().from(outboxMessages)
    .where(and(eq(outboxMessages.tenantId, tenant), eq(outboxMessages.correlationId, corr)))));
}
async function postErasure(body: object, tid = TENANT) {
  const app = await buildApp();
  const res = await app.inject({ method: "POST", url: "/v1/visitor/dpdp/erasure-requests", headers: auth(tid), payload: body });
  await queue.drain();
  return res;
}
function smsFor(rows: { topic: string; payload: unknown }[]) {
  return rows.filter((r) => r.topic === "notification.send"
    && (r.payload as { eventType?: string }).eventType === "visitor.dpdp.erasure_confirmed");
}

beforeAll(async () => {
  registerDpdpConsumers(queue);
  for (const [t, l] of [[TENANT, LOC], [OTHER_TENANT, OTHER_LOC]] as const) {
    await runWithTenant(t, () => db.transaction((tx) => tx.insert(locations).values({
      id: l, tenantId: t, name: "DEF01 Loc", businessHours: BH, createdBy: ACTOR, updatedBy: ACTOR })));
  }
  await insertRow(TENANT, LOC, ids.fresh, PHONE, true);
  await insertRow(TENANT, LOC, ids.bystander, "+919811100099", true);
  await insertRow(OTHER_TENANT, OTHER_LOC, ids.otherTenant, PHONE, true); // same phone, other tenant
});

afterAll(async () => {
  for (const [t, id] of [[TENANT, ids.fresh], [TENANT, ids.legacy], [TENANT, ids.bystander], [OTHER_TENANT, ids.otherTenant]] as const) {
    await runWithTenant(t, () => db.transaction((tx) => tx.delete(visitRequests).where(eq(visitRequests.id, id))));
  }
  await runWithTenant(TENANT, () => db.transaction((tx) => tx.delete(locations).where(eq(locations.id, LOC))));
  await runWithTenant(OTHER_TENANT, () => db.transaction((tx) => tx.delete(locations).where(eq(locations.id, OTHER_LOC))));
});

describe("phone blind index", () => {
  it("is deterministic across formats and never contains the cleartext phone", () => {
    expect(canonicalPhone("+91 98111-00001")).toBe("9811100001");
    expect(phoneLookup("+919811100001")).toBe(phoneLookup("09811100001"));
    expect(phoneLookup("9811100001")).toBe(phoneLookup("+91 98111 00001"));
    expect(phoneLookup("9811100001")).not.toBe(phoneLookup("9811100002"));
    expect(phoneLookup("9811100001")).not.toContain("9811100001");
    expect(phoneLookup("no digits")).toBeNull();
  });
  it("stored phone stays random-IV ciphertext (lookup is a separate column)", async () => {
    const raw = await runWithTenant(TENANT, () => scopedRead((tx) =>
      tx.execute(sql`select visitor_phone from visitor.visit_requests where id = ${ids.fresh}`)));
    const stored = (raw as unknown as { visitor_phone: string }[])[0]!.visitor_phone;
    expect(stored.startsWith("enc:v2:")).toBe(true);
    expect(stored).not.toContain("9811100001");
  });
});

describe("DEF-01 erasure by phone", () => {
  it("matches the row by phone, stamps it, and sends the SMS only because rows matched", async () => {
    const res = await postErasure({ visitorPhone: "+91 98111-00001" }); // different formatting than stored
    expect(res.statusCode).toBe(202);
    const body = res.json().data;
    expect(body.recordsMarked).toBe(1);

    expect((await row(TENANT, ids.fresh)).erasureRequestedAt).not.toBeNull();
    expect((await row(TENANT, ids.bystander)).erasureRequestedAt).toBeNull();
    // Same phone in ANOTHER tenant is untouched (tenant isolation).
    expect((await row(OTHER_TENANT, ids.otherTenant)).erasureRequestedAt).toBeNull();

    // erasureId is the message id, not the correlation id; find outbox rows by the accepted event.
    const all = await runWithTenant(TENANT, () => scopedRead((tx) => tx.select().from(outboxMessages)
      .where(eq(outboxMessages.tenantId, TENANT))));
    const accepted = all.find((r) => (r.payload as { erasureId?: string }).erasureId === body.erasureId);
    expect(accepted).toBeDefined();
    expect((accepted!.payload as { recordsMarked: number }).recordsMarked).toBe(1);
    const sms = smsFor(all.filter((r) => r.correlationId === accepted!.correlationId));
    expect(sms).toHaveLength(1);
    expect((sms[0]!.payload as { recipient: string }).recipient).toBe(PHONE);
  });

  it("backfills a pre-migration row (NULL lookup) and then matches it", async () => {
    await insertRow(TENANT, LOC, ids.legacy, LEGACY_PHONE, false); // pre-migration row, NULL lookup
    expect((await row(TENANT, ids.legacy)).visitorPhoneLookup).toBeNull();
    const res = await postErasure({ visitorPhone: LEGACY_PHONE });
    expect(res.json().data.recordsMarked).toBe(1);
    const after = await row(TENANT, ids.legacy);
    expect(after.erasureRequestedAt).not.toBeNull();
    expect(after.visitorPhoneLookup).toBe(phoneLookup(LEGACY_PHONE));
  });

  it("sends NO accepted event and NO SMS when no row matched (the original silent no-op)", async () => {
    const res = await postErasure({ visitorPhone: "+919000000000" });
    expect(res.statusCode).toBe(202);
    expect(res.json().data.recordsMarked).toBe(0);
    const all = await runWithTenant(TENANT, () => scopedRead((tx) => tx.select().from(outboxMessages)
      .where(eq(outboxMessages.tenantId, TENANT))));
    expect(all.some((r) => (r.payload as { erasureId?: string }).erasureId === res.json().data.erasureId)).toBe(false);
    // Redelivery/second request for an already-stamped phone also matches nothing -> still no SMS.
    const again = await postErasure({ visitorPhone: PHONE });
    expect(again.json().data.recordsMarked).toBe(0);
    const all2 = await runWithTenant(TENANT, () => scopedRead((tx) => tx.select().from(outboxMessages)
      .where(eq(outboxMessages.tenantId, TENANT))));
    expect(all2.some((r) => (r.payload as { erasureId?: string }).erasureId === again.json().data.erasureId)).toBe(false);
  });

  it("does not put the cleartext phone on the queue command or in the accepted event", async () => {
    const all = await runWithTenant(TENANT, () => scopedRead((tx) => tx.select().from(outboxMessages)
      .where(eq(outboxMessages.tenantId, TENANT))));
    const accepted = all.filter((r) => r.topic.includes("erasure"));
    expect(JSON.stringify(accepted)).not.toContain("9811100001");
    expect(JSON.stringify(accepted)).not.toContain(LEGACY_PHONE);
  });

  it("rejects a phone with no digits instead of silently matching nothing", async () => {
    const res = await postErasure({ visitorPhone: "abc" });
    expect(res.statusCode).toBe(422);
  });

  it("backfill is idempotent", async () => {
    const n = await runWithTenant(TENANT, () => db.transaction((tx) => backfillPhoneLookup(tx, TENANT)));
    expect(n).toBe(0);
  });
});
