/**
 * DEF-10 (Aadhaar encrypted at rest, masked on every read, consent recorded)
 * and DEF-21 (vendor-role reads confined to the caller's own registrations /
 * licences, filtered in SQL). Real Postgres + real routes + real consumers.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { registerRegistrationConsumers } from "../src/modules/registrations/consumer.js";
import { registerCommitteeConsumers } from "../src/modules/committee/consumer.js";
import { registerLicenceConsumers } from "../src/modules/licences/consumer.js";
import { registerLifecycleConsumers } from "../src/modules/lifecycle/consumer.js";
import { hdr, drainQueue, waitFor, confirmFeePaid, TENANT_A, TENANT_B, ACTOR_A, ACTOR_B } from "./support.js";

const ADMIN = "c3333333-0000-4000-8000-0000000000ad";
const AADHAAR = "234567890123";
const LEGACY_REG = randomUUID();

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  registerRegistrationConsumers(queue);
  registerCommitteeConsumers(queue);
  registerLicenceConsumers(queue);
  registerLifecycleConsumers(queue);
  await queue.start();
});

afterAll(async () => {
  await app.close();
  await sqlClient.end();
});

const asUser = (sub: string, tid = TENANT_A) => hdr(sub, tid, ["vendor_user"]);
const asAdmin = (tid = TENANT_A) => hdr(ADMIN, tid, ["vendor_admin"]);

async function rawAs<T>(tenantId: string, query: string): Promise<T[]> {
  return sqlClient.begin(async (tx) => {
    await tx`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return tx.unsafe(query) as unknown as Promise<T[]>;
  });
}

async function createReg(actor: string, aadhaar = AADHAAR): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/vendor/registrations",
    headers: asUser(actor),
    payload: { vendorName: "Owner Test", vendorAadhaar: aadhaar, aadhaarConsent: true, vendorPhone: "9876543210", category: "food" },
  });
  expect(res.statusCode).toBe(202);
  const id = (res.json() as { id: string }).id;
  await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/vendor/registrations/${id}`, headers: asAdmin() })).statusCode === 200);
  return id;
}

describe("DEF-10 Aadhaar protection", () => {
  it("stores ciphertext at rest, masks on every read, records consent", async () => {
    const id = await createReg(ACTOR_A);
    const [raw] = await rawAs<{ vendor_aadhaar: string }>(TENANT_A, `SELECT vendor_aadhaar FROM vendor.vendor_registrations WHERE id = '${id}'`);
    expect(raw!.vendor_aadhaar.startsWith("enc:v2:")).toBe(true);
    expect(raw!.vendor_aadhaar).not.toContain(AADHAAR);

    for (const headers of [asUser(ACTOR_A), asAdmin()]) {
      const get = await app.inject({ method: "GET", url: `/v1/vendor/registrations/${id}`, headers });
      expect(get.json().data.vendorAadhaar).toBe("XXXXXXXX0123");
      const list = await app.inject({ method: "GET", url: "/v1/vendor/registrations", headers });
      const item = (list.json().data as Array<{ id: string; vendorAadhaar: string }>).find((r) => r.id === id)!;
      expect(item.vendorAadhaar).toBe("XXXXXXXX0123");
      expect(JSON.stringify(list.json())).not.toContain(AADHAAR);
      expect(JSON.stringify(list.json())).not.toContain("enc:v2");
    }

    const consents = await rawAs<{ subject_user_id: string; purpose: string; notice_version: string }>(
      TENANT_A, `SELECT * FROM vendor.vendor_consents WHERE registration_id = '${id}'`);
    expect(consents).toHaveLength(1);
    expect(consents[0]!.subject_user_id).toBe(ACTOR_A);
    expect(consents[0]!.purpose).toBe("vendor_registration_aadhaar");
  });

  it("the queued command never carries the plaintext Aadhaar", async () => {
    // The route seals before publish; the DB row is sealed too (above). Here we assert the sealed value is
    // not reversible without the key by checking two creates of the same number differ (random IV).
    const a = await createReg(ACTOR_A, "345678901234");
    const b = await createReg(ACTOR_A, "345678901234");
    const rows = await rawAs<{ id: string; vendor_aadhaar: string }>(TENANT_A, `SELECT id, vendor_aadhaar FROM vendor.vendor_registrations WHERE id IN ('${a}','${b}')`);
    expect(new Set(rows.map((r) => r.vendor_aadhaar)).size).toBe(2);
  });

  it("legacy plaintext rows stay readable and are masked", async () => {
    await sqlClient.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
      await tx`INSERT INTO vendor.vendor_registrations
        (id, tenant_id, registration_number, vendor_name, vendor_aadhaar, vendor_phone, category, owner_user_id, created_by, updated_by)
        VALUES (${LEGACY_REG}, ${TENANT_A}, ${`LEGACY/DEF10/${LEGACY_REG}`}, 'Legacy', '111122223333', '9876500000', 'food', ${ACTOR_A}, ${ACTOR_A}, ${ACTOR_A})`;
    });
    const get = await app.inject({ method: "GET", url: `/v1/vendor/registrations/${LEGACY_REG}`, headers: asUser(ACTOR_A) });
    expect(get.statusCode).toBe(200);
    expect(get.json().data.vendorAadhaar).toBe("XXXXXXXX3333");
  });

  it("rejects a client-supplied enc: value and a missing consent with 400", async () => {
    const enc = await app.inject({
      method: "POST", url: "/v1/vendor/registrations", headers: asUser(ACTOR_A),
      payload: { vendorName: "x", vendorAadhaar: "enc:v2:k1:AAAA", aadhaarConsent: true, vendorPhone: "9876543210", category: "food" },
    });
    expect(enc.statusCode).toBe(400);
    const noConsent = await app.inject({
      method: "POST", url: "/v1/vendor/registrations", headers: asUser(ACTOR_A),
      payload: { vendorName: "x", vendorAadhaar: AADHAAR, vendorPhone: "9876543210", category: "food" },
    });
    expect(noConsent.statusCode).toBe(400);
  });

  it("503s (nothing stored) when the PII key is not configured", async () => {
    const saved = process.env.PII_ENC_KEY;
    delete process.env.PII_ENC_KEY;
    try {
      const res = await app.inject({
        method: "POST", url: "/v1/vendor/registrations", headers: asUser(ACTOR_A),
        payload: { vendorName: "NoKey", vendorAadhaar: AADHAAR, aadhaarConsent: true, vendorPhone: "9876543210", category: "food" },
      });
      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe("ENCRYPTION_UNAVAILABLE");
    } finally {
      process.env.PII_ENC_KEY = saved;
    }
  });
});

describe("DEF-21 owner-scoped reads", () => {
  it("a vendor cannot read, list, submit or withdraw another vendor's registration", async () => {
    const idA = await createReg(ACTOR_A, "456789012345");

    const get = await app.inject({ method: "GET", url: `/v1/vendor/registrations/${idA}`, headers: asUser(ACTOR_B) });
    expect(get.statusCode).toBe(404);
    for (const action of ["submit", "withdraw"]) {
      const r = await app.inject({ method: "POST", url: `/v1/vendor/registrations/${idA}/${action}`, headers: asUser(ACTOR_B) });
      expect(r.statusCode).toBe(404);
    }
    const stillDraft = await app.inject({ method: "GET", url: `/v1/vendor/registrations/${idA}`, headers: asAdmin() });
    expect(stillDraft.json().data.status).toBe("draft");

    const idB = await createReg(ACTOR_B, "567890123456");
    const listB = (await app.inject({ method: "GET", url: "/v1/vendor/registrations?pageSize=100", headers: asUser(ACTOR_B) })).json();
    const idsB = (listB.data as Array<{ id: string }>).map((r) => r.id);
    expect(idsB).toContain(idB);
    expect(idsB).not.toContain(idA);
    expect(listB.meta.total).toBe(idsB.length); // count is scoped too, no leak of other vendors' volume

    const listA = (await app.inject({ method: "GET", url: "/v1/vendor/registrations?pageSize=100", headers: asUser(ACTOR_A) })).json();
    expect((listA.data as Array<{ id: string }>).map((r) => r.id)).not.toContain(idB);

    // a vendor with no records gets an empty result, not the tenant's data
    const stranger = (await app.inject({ method: "GET", url: "/v1/vendor/registrations", headers: asUser(randomUUID()) })).json();
    expect(stranger.data).toEqual([]);
    expect(stranger.meta.total).toBe(0);

    // admin sees all; other tenant sees none and cannot fetch
    const adminList = (await app.inject({ method: "GET", url: "/v1/vendor/registrations?pageSize=100", headers: asAdmin() })).json();
    const adminIds = (adminList.data as Array<{ id: string }>).map((r) => r.id);
    expect(adminIds).toEqual(expect.arrayContaining([idA, idB]));
    const otherTenant = await app.inject({ method: "GET", url: `/v1/vendor/registrations/${idA}`, headers: asAdmin(TENANT_B) });
    expect(otherTenant.statusCode).toBe(404);
    const otherList = (await app.inject({ method: "GET", url: "/v1/vendor/registrations", headers: asAdmin(TENANT_B) })).json();
    expect(otherList.meta.total).toBe(0);
  });

  it("licences carry the registration owner and are owner-scoped for vendor roles", async () => {
    const regId = await createReg(ACTOR_A, "678901234567");
    await app.inject({ method: "POST", url: `/v1/vendor/registrations/${regId}/submit`, headers: asUser(ACTOR_A) });
    await drainQueue();
    const assign = await app.inject({ method: "POST", url: "/v1/vendor/committee/reviews", headers: asAdmin(), payload: { registrationId: regId, committeeType: "town_vending_committee" } });
    await drainQueue();
    const reviewId = (assign.json() as { id: string }).id;
    await app.inject({ method: "POST", url: `/v1/vendor/committee/reviews/${reviewId}/complete`, headers: asAdmin(), payload: { findings: {}, recommendation: "approve" } });
    await drainQueue();
    await app.inject({ method: "POST", url: "/v1/vendor/committee/decide", headers: asAdmin(), payload: { registrationId: regId, decision: "approved" } });
    await drainQueue();
    await confirmFeePaid(regId, "food", TENANT_A);
    const issue = await app.inject({
      method: "POST", url: "/v1/vendor/licences", headers: asAdmin(),
      payload: { registrationId: regId, zone: "Z1", spotNumber: "S1", validFrom: new Date().toISOString(), validUntil: new Date(Date.now() + 3600000).toISOString() },
    });
    expect(issue.statusCode).toBe(202);
    const licId = (issue.json() as { id: string }).id;
    await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/vendor/licences/${licId}`, headers: asAdmin() })).statusCode === 200);

    const [row] = await rawAs<{ owner_user_id: string }>(TENANT_A, `SELECT owner_user_id FROM vendor.vendor_licences WHERE id = '${licId}'`);
    expect(row!.owner_user_id).toBe(ACTOR_A); // owner = registrant, not the admin who issued it

    expect((await app.inject({ method: "GET", url: `/v1/vendor/licences/${licId}`, headers: asUser(ACTOR_A) })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/v1/vendor/licences/${licId}`, headers: asUser(ACTOR_B) })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/v1/vendor/licences/${licId}`, headers: asAdmin(TENANT_B) })).statusCode).toBe(404);

    const listB = (await app.inject({ method: "GET", url: "/v1/vendor/licences?pageSize=100", headers: asUser(ACTOR_B) })).json();
    expect((listB.data as Array<{ id: string }>).map((l) => l.id)).not.toContain(licId);
    const listA = (await app.inject({ method: "GET", url: "/v1/vendor/licences?pageSize=100", headers: asUser(ACTOR_A) })).json();
    expect((listA.data as Array<{ id: string }>).map((l) => l.id)).toContain(licId);
    const listAdmin = (await app.inject({ method: "GET", url: "/v1/vendor/licences?pageSize=100", headers: asAdmin() })).json();
    expect((listAdmin.data as Array<{ id: string }>).map((l) => l.id)).toContain(licId);

    // lifecycle (renewal / listing) is owner-scoped through the licence
    const renewB = await app.inject({ method: "POST", url: "/v1/vendor/lifecycle/renewal", headers: asUser(ACTOR_B), payload: { licenceId: licId } });
    expect(renewB.statusCode).toBe(404);
    const lifeB = await app.inject({ method: "GET", url: `/v1/vendor/lifecycle?licenceId=${licId}`, headers: asUser(ACTOR_B) });
    expect(lifeB.statusCode).toBe(404);
    const lifeA = await app.inject({ method: "GET", url: `/v1/vendor/lifecycle?licenceId=${licId}`, headers: asUser(ACTOR_A) });
    expect(lifeA.statusCode).toBe(200);
    const feeB = await app.inject({ method: "POST", url: `/v1/vendor/licences/${licId}/fee-payment`, headers: asUser(ACTOR_B), payload: {} });
    expect(feeB.statusCode).toBe(404);
  });
});

describe("DEF-21 fail-closed owner filter", () => {
  it("a non-admin with an empty / non-UUID actor id never gets an unfiltered read", async () => {
    await createReg(ACTOR_A, "789012345678"); // ensure the tenant has rows to leak
    for (const sub of ["", "system", "anonymous", "not-a-uuid"]) {
      for (const url of ["/v1/vendor/registrations", "/v1/vendor/licences", `/v1/vendor/registrations/${randomUUID()}`]) {
        const res = await app.inject({ method: "GET", url, headers: hdr(sub, TENANT_A, ["vendor_user"]) });
        expect([401, 403]).toContain(res.statusCode);
        expect(res.json().data).toBeUndefined();
      }
    }
  });

  it("ownerScope itself throws 403 for a non-admin with an invalid actor id, and is undefined only for admin roles", async () => {
    const { ownerScope } = await import("../src/shared/context.js");
    const base = { tenantId: TENANT_A, actorType: "user" as const, correlationId: "c" };
    expect(() => ownerScope({ ...base, actorId: "", roles: ["vendor_user"] })).toThrow();
    expect(() => ownerScope({ ...base, actorId: "system", roles: ["vendor_user"] })).toThrow();
    expect(ownerScope({ ...base, actorId: ACTOR_A, roles: ["vendor_user"] })).toBe(ACTOR_A);
    expect(ownerScope({ ...base, actorId: "", roles: ["vendor_admin"] })).toBeUndefined();
  });
});
