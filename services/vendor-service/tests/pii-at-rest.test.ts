/**
 * Vendor PII at rest: vendor_name + vendor_phone (and Aadhaar) are enc:v2
 * ciphertext, masked on every read, every read emits `pii.access.logged`, and
 * the deploy backfill seals legacy plaintext idempotently. Real Postgres.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { backfillTable, VENDOR_PII_TARGETS } from "@civitasone/pii-crypto";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { registerRegistrationConsumers } from "../src/modules/registrations/consumer.js";
import { decryptPii, encryptPii, isEncrypted, sealPii } from "../src/shared/pii-crypto.js";
import { hdr, waitFor, TENANT_A, ACTOR_A, ACTOR_B } from "./support.js";

const ADMIN = "c3333333-0000-4000-8000-0000000000ad";
const NAME = "Ramesh Kumar";
const PHONE = "9876543210";
let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  registerRegistrationConsumers(queue);
  await queue.start();
});
afterAll(async () => {
  await app.close();
  await sqlClient.end();
});

const asUser = (sub: string) => hdr(sub, TENANT_A, ["vendor_user"]);
const asAdmin = () => hdr(ADMIN, TENANT_A, ["vendor_admin"]);

async function rawAs<T>(query: string): Promise<T[]> {
  return sqlClient.begin(async (tx) => {
    await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
    return tx.unsafe(query) as unknown as Promise<T[]>;
  });
}

async function createReg(actor: string, aadhaar: string): Promise<string> {
  const res = await app.inject({
    method: "POST", url: "/v1/vendor/registrations", headers: asUser(actor),
    payload: { vendorName: NAME, vendorAadhaar: aadhaar, aadhaarConsent: true, vendorPhone: PHONE, category: "food" },
  });
  expect(res.statusCode).toBe(202);
  const id = (res.json() as { id: string }).id;
  await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/vendor/registrations/${id}`, headers: asAdmin() })).statusCode === 200);
  return id;
}

async function piiAccessEvents(resourceId: string) {
  const rows = await rawAs<{ topic: string; event_type: string; actor_id: string; payload: Record<string, unknown> }>(
    `SELECT topic, event_type, actor_id, payload FROM _outbox.messages WHERE event_type = 'pii.access.logged' AND payload->>'resourceId' = '${resourceId}'`);
  return rows;
}

describe("vendor name/phone sealed at rest", () => {
  it("stores enc:v2 ciphertext, masks on read, and emits pii.access.logged per read", async () => {
    const id = await createReg(ACTOR_A, "234567890124");
    const [raw] = await rawAs<{ vendor_name: string; vendor_phone: string; vendor_aadhaar: string }>(
      `SELECT vendor_name, vendor_phone, vendor_aadhaar FROM vendor.vendor_registrations WHERE id = '${id}'`);
    for (const v of [raw!.vendor_name, raw!.vendor_phone, raw!.vendor_aadhaar]) expect(isEncrypted(v)).toBe(true);
    expect(raw!.vendor_name).not.toContain("Ramesh");
    expect(raw!.vendor_phone).not.toContain(PHONE);
    expect(decryptPii(raw!.vendor_name)).toBe(NAME);
    expect(decryptPii(raw!.vendor_phone)).toBe(PHONE);

    const before = (await piiAccessEvents(id)).length;
    const get = await app.inject({ method: "GET", url: `/v1/vendor/registrations/${id}`, headers: asUser(ACTOR_A) });
    expect(get.json().data.vendorName).toBe("R*** K***");
    expect(get.json().data.vendorPhone).toBe("******3210");
    const list = await app.inject({ method: "GET", url: "/v1/vendor/registrations", headers: asAdmin() });
    const item = (list.json().data as Array<{ id: string; vendorName: string; vendorPhone: string }>).find((r) => r.id === id)!;
    expect(item.vendorName).toBe("R*** K***");
    expect(item.vendorPhone).toBe("******3210");
    expect(JSON.stringify([get.json(), list.json()])).not.toMatch(/Ramesh|9876543210|enc:v2/);

    const events = await piiAccessEvents(id);
    expect(events.length).toBe(before + 2); // one GET + one list
    const e = events[events.length - 1]!;
    expect(e.topic).toBe("audit.event.record");
    expect(e.payload).toMatchObject({ resourceType: "vendor_registration", resourceId: id });
    expect(typeof e.payload.accessId).toBe("string");
    expect(typeof e.payload.accessedAt).toBe("string");
    expect(JSON.stringify(events)).not.toMatch(/Ramesh|9876543210/);
  });

  it("a denied (other-owner) read emits no pii.access.logged", async () => {
    const id = await createReg(ACTOR_A, "234567890125");
    const before = (await piiAccessEvents(id)).length;
    const res = await app.inject({ method: "GET", url: `/v1/vendor/registrations/${id}`, headers: asUser(ACTOR_B) });
    expect(res.statusCode).toBe(404);
    expect((await piiAccessEvents(id)).length).toBe(before);
  });
});

describe("vendor PII backfill", () => {
  it("seals legacy plaintext name/phone/aadhaar in place, keeps values, and is idempotent", async () => {
    const legacy = randomUUID();
    await sqlClient.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
      await tx`INSERT INTO vendor.vendor_registrations
        (id, tenant_id, registration_number, vendor_name, vendor_aadhaar, vendor_phone, category, owner_user_id, created_by, updated_by)
        VALUES (${legacy}, ${TENANT_A}, ${`LEGACY/PII/${legacy}`}, 'Legacy Vendor', '111122223333', '9876500000', 'food', ${ACTOR_A}, ${ACTOR_A}, ${ACTOR_A})`;
    });
    const crypto = { isEncrypted, sealPii, decryptPii };
    // Service role + FORCE RLS: the runner lifts FORCE inside each batch tx (owner role),
    // matching the documented `--lift-force-rls` deploy mode; it restores FORCE before COMMIT.
    const run = () => backfillTable(sqlClient as never, VENDOR_PII_TARGETS[0]!, crypto, { liftForceRls: true });
    const first = await run();
    expect(first.sealed).toBeGreaterThanOrEqual(1);
    expect(first.remainingPlaintext).toBe(0);
    expect(first.decryptErrors).toBe(0);
    const [row] = await rawAs<{ vendor_name: string; vendor_phone: string; vendor_aadhaar: string }>(
      `SELECT vendor_name, vendor_phone, vendor_aadhaar FROM vendor.vendor_registrations WHERE id = '${legacy}'`);
    expect(isEncrypted(row!.vendor_name) && isEncrypted(row!.vendor_phone) && isEncrypted(row!.vendor_aadhaar)).toBe(true);
    expect(decryptPii(row!.vendor_name)).toBe("Legacy Vendor");
    expect(decryptPii(row!.vendor_phone)).toBe("9876500000");
    expect(decryptPii(row!.vendor_aadhaar)).toBe("111122223333");

    const second = await run();
    expect(second.sealed).toBe(0);
    expect(second.remainingPlaintext).toBe(0);
    const [again] = await rawAs<{ vendor_name: string }>(`SELECT vendor_name FROM vendor.vendor_registrations WHERE id = '${legacy}'`);
    expect(again!.vendor_name).toBe(row!.vendor_name); // untouched on re-run

    const [force] = await sqlClient`SELECT relforcerowsecurity AS f FROM pg_class WHERE oid = 'vendor.vendor_registrations'::regclass`;
    expect(force!.f).toBe(true);
    expect(encryptPii("x")).not.toBe(encryptPii("x"));
  });
});
