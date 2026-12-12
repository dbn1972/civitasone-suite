/**
 * DEF-03 — confirmation-gated licence fee (real Postgres, real consumers).
 *
 *  1. A caller-typed transaction id never marks a fee paid / never unlocks
 *     licence issue.
 *  2. A finance.payment.confirmed confirmation sets registration.fee_paid and
 *     unlocks issue (and the licence is born fee_paid with the reference).
 *  3. The challan raised on approval is calculateLicenceFeeMinor(category),
 *     NOT the registration fee.
 *  4. Wrong amount / foreign source confirmations are ignored.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { runWithTenant } from "@civitasone/db";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { vendorRegistrations } from "../src/modules/registrations/schema.js";
import { vendorLicences } from "../src/modules/licences/schema.js";
import { calculateLicenceFeeMinor } from "../src/modules/licences/domain.js";
import { calculateFeeMinor } from "../src/modules/registrations/domain.js";
import { registerRegistrationConsumers } from "../src/modules/registrations/consumer.js";
import { registerCommitteeConsumers } from "../src/modules/committee/consumer.js";
import { registerLicenceConsumers } from "../src/modules/licences/consumer.js";
import { COMMANDS } from "../src/topics.js";
import { hdr, drainQueue, waitFor, confirmFeePaid, TENANT_A, ACTOR_A } from "./support.js";

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  registerRegistrationConsumers(queue);
  registerCommitteeConsumers(queue);
  registerLicenceConsumers(queue);
  await queue.start();
});

afterAll(async () => {
  await app.close();
  await sqlClient.end();
});

let aadhaarSeq = 700000000000;

async function approvedUnpaid(category: "food" | "service" | "non_food" = "food"): Promise<string> {
  const create = await app.inject({
    method: "POST",
    url: "/v1/vendor/registrations",
    headers: hdr(ACTOR_A, TENANT_A, ["vendor_user"]),
    payload: { vendorName: "Def03 Vendor", aadhaarConsent: true, vendorAadhaar: String(aadhaarSeq++), vendorPhone: "9876500003", category },
  });
  const regId = (create.json() as { id: string }).id;
  await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/vendor/registrations/${regId}`, headers: hdr() })).statusCode === 200);
  await app.inject({ method: "POST", url: `/v1/vendor/registrations/${regId}/submit`, headers: hdr() });
  await drainQueue();
  const assign = await app.inject({ method: "POST", url: "/v1/vendor/committee/reviews", headers: hdr(), payload: { registrationId: regId, committeeType: "town_vending_committee" } });
  await drainQueue();
  const reviewId = (assign.json() as { id: string }).id;
  await app.inject({ method: "POST", url: `/v1/vendor/committee/reviews/${reviewId}/complete`, headers: hdr(), payload: { findings: {}, recommendation: "approve" } });
  await drainQueue();
  await app.inject({ method: "POST", url: "/v1/vendor/committee/decide", headers: hdr(), payload: { registrationId: regId, decision: "approved" } });
  await drainQueue();
  return regId;
}

const issueBody = (registrationId: string) => ({
  registrationId,
  zone: "Zone D3",
  spotNumber: "D-3",
  validFrom: new Date().toISOString(),
  validUntil: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString(),
});

async function reg(id: string) {
  return (await app.inject({ method: "GET", url: `/v1/vendor/registrations/${id}`, headers: hdr() })).json().data;
}

async function licenceForRegistration(registrationId: string) {
  const list = (await app.inject({ method: "GET", url: "/v1/vendor/licences?pageSize=100", headers: hdr() })).json().data as Array<{ id: string; registrationId: string }>;
  return list.find((l) => l.registrationId === registrationId);
}

describe("DEF-03 — a typed transaction id never pays a fee or unlocks a licence", () => {
  it("approved-but-unpaid registration: fee_paid is false and POST /licences is refused", async () => {
    const regId = await approvedUnpaid();
    expect((await reg(regId)).feePaid).toBe(false);
    const res = await app.inject({ method: "POST", url: "/v1/vendor/licences", headers: hdr(), payload: issueBody(regId) });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("FEE_NOT_CONFIRMED");
  });

  it("the consumer re-checks: an issueLicence command published around the route creates NO licence", async () => {
    const regId = await approvedUnpaid();
    const id = randomUUID();
    await queue.publish(COMMANDS.issueLicence, {
      messageId: randomUUID(),
      type: COMMANDS.issueLicence,
      tenantId: TENANT_A,
      actorId: ACTOR_A,
      correlationId: randomUUID(),
      schemaVersion: "1.0",
      payload: { id, tenantId: TENANT_A, ...issueBody(regId) },
    });
    await drainQueue();
    expect((await app.inject({ method: "GET", url: `/v1/vendor/licences/${id}`, headers: hdr() })).statusCode).toBe(404);
    expect(await licenceForRegistration(regId)).toBeUndefined();
  });

  it("POST fee-payment with a typed transaction id never marks anything paid (no licence exists to pay)", async () => {
    const regId = await approvedUnpaid();
    const res = await app.inject({
      method: "POST",
      url: `/v1/vendor/licences/${randomUUID()}/fee-payment`,
      headers: hdr(ACTOR_A, TENANT_A, ["vendor_user"]),
      payload: { transactionId: "TXN-FORGED" },
    });
    expect(res.statusCode).toBe(404);
    await drainQueue();
    const r = await reg(regId);
    expect(r.feePaid).toBe(false);
    expect(r.feeTransactionId ?? null).toBeNull();
  });
});

describe("DEF-03 — a finance payment confirmation sets fee_paid and unlocks issue", () => {
  it("finance.payment.confirmed -> registration.fee_paid=true + reference; issue now accepted; licence born paid", async () => {
    const regId = await approvedUnpaid();
    await confirmFeePaid(regId, "food");
    const r = await reg(regId);
    expect(r.feePaid).toBe(true);
    expect(r.feeTransactionId).toBe(`CHLN/TEST/${regId.slice(0, 8)}`);

    const res = await app.inject({ method: "POST", url: "/v1/vendor/licences", headers: hdr(), payload: issueBody(regId) });
    expect(res.statusCode).toBe(202);
    const licId = (res.json() as { id: string }).id;
    await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/vendor/licences/${licId}`, headers: hdr() })).statusCode === 200);
    const lic = (await app.inject({ method: "GET", url: `/v1/vendor/licences/${licId}`, headers: hdr() })).json().data;
    expect(lic.feePaid).toBe(true);
    expect(lic.feeTransactionId).toBe(r.feeTransactionId);
  });

  it("a redelivered confirmation is an idempotent no-op", async () => {
    const regId = await approvedUnpaid("service");
    await confirmFeePaid(regId, "service");
    const v1 = (await reg(regId)).version;
    await confirmFeePaid(regId, "service", TENANT_A, { challanNo: "CHLN/OTHER" });
    const after = await reg(regId);
    expect(after.version).toBe(v1);
    expect(after.feeTransactionId).toBe(`CHLN/TEST/${regId.slice(0, 8)}`);
  });

  it("ignores confirmations with the wrong amount (registration fee instead of licence fee) or a foreign source", async () => {
    const regId = await approvedUnpaid("food");
    // Paying only the REGISTRATION fee must not unlock the licence.
    await confirmFeePaid(regId, "food", TENANT_A, { amountMinor: String(calculateFeeMinor({ category: "food" })) });
    expect((await reg(regId)).feePaid).toBe(false);
    // Another service's challan referencing this id is not ours.
    await confirmFeePaid(regId, "food", TENANT_A, { sourceService: "shop" });
    expect((await reg(regId)).feePaid).toBe(false);
    // Garbage amount.
    await confirmFeePaid(regId, "food", TENANT_A, { amountMinor: "not-a-number" });
    expect((await reg(regId)).feePaid).toBe(false);
  });
});

describe("DEF-03 — the challan uses the licence fee schedule, not the registration fee", () => {
  it.each(["food", "service", "non_food"] as const)("approval raises finance.challan.create = calculateLicenceFeeMinor(%s)", async (category) => {
    const regId = await approvedUnpaid(category);
    const rows = await runWithTenant(TENANT_A, () =>
      db.transaction((tx) =>
        tx.select().from(outboxMessages).where(and(eq(outboxMessages.tenantId, TENANT_A), eq(outboxMessages.topic, "finance.challan.create"))),
      ),
    );
    const mine = rows.filter((r) => (r.payload as { sourceRef?: string }).sourceRef === regId);
    expect(mine).toHaveLength(1);
    const payload = mine[0]!.payload as { amountMinor: string; sourceService: string };
    expect(payload.sourceService).toBe("vendor");
    expect(payload.amountMinor).toBe(String(calculateLicenceFeeMinor(category)));
    expect(BigInt(payload.amountMinor)).not.toBe(calculateFeeMinor({ category }));
  });
});

async function challansFor(regId: string) {
  const rows = await runWithTenant(TENANT_A, () =>
    db.transaction((tx) =>
      tx.select().from(outboxMessages).where(and(eq(outboxMessages.tenantId, TENANT_A), eq(outboxMessages.topic, "finance.challan.create"))),
    ),
  );
  return rows.filter((r) => (r.payload as { sourceRef?: string }).sourceRef === regId);
}

describe("DEF-03 review follow-ups", () => {
  it("fails closed on currency: a confirmation with no currency does not mark the fee paid", async () => {
    const regId = await approvedUnpaid();
    await confirmFeePaid(regId, "food", TENANT_A, { currency: undefined });
    expect((await reg(regId)).feePaid).toBe(false);
    await confirmFeePaid(regId, "food", TENANT_A, { currency: "USD" });
    expect((await reg(regId)).feePaid).toBe(false);
  });

  it("fee-payment on a legacy UNPAID licence queues NO command and never marks it paid (fails on the old code)", async () => {
    const licId = randomUUID();
    await runWithTenant(TENANT_A, () =>
      db.transaction((tx) =>
        tx.insert(vendorLicences).values({
          id: licId, tenantId: TENANT_A, licenceNumber: `LEGACY/${licId}`, registrationId: randomUUID(),
          status: "active", verificationCode: licId.slice(0, 8).toUpperCase(), feePaid: false,
          ownerUserId: ACTOR_A, createdBy: ACTOR_A, updatedBy: ACTOR_A,
        }),
      ),
    );
    const spy = vi.spyOn(queue, "publish");
    const res = await app.inject({
      method: "POST",
      url: `/v1/vendor/licences/${licId}/fee-payment`,
      headers: hdr(ACTOR_A, TENANT_A, ["vendor_user"]),
      payload: { transactionId: "TXN-FORGED" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("PAYMENT_NOT_CONFIRMED");
    await drainQueue();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    const lic = (await app.inject({ method: "GET", url: `/v1/vendor/licences/${licId}`, headers: hdr() })).json().data;
    expect(lic.feePaid).toBe(false);
    expect(lic.feeTransactionId ?? null).toBeNull();
  });

  it("backfill raises the licence-fee challan once for legacy approved+unpaid+unlicensed registrations, skipping paid and licensed ones, and is idempotent", async () => {
    const legacy = await approvedUnpaid("food");
    const paid = await approvedUnpaid("service");
    await confirmFeePaid(paid, "service");
    const licensed = await approvedUnpaid("food");
    await confirmFeePaid(licensed, "food");
    const issued = await app.inject({ method: "POST", url: "/v1/vendor/licences", headers: hdr(), payload: issueBody(licensed) });
    expect(issued.statusCode).toBe(202);
    await drainQueue();

    // Simulate pre-fix data: approved before the approval step raised a challan.
    await runWithTenant(TENANT_A, () =>
      db.transaction((tx) =>
        tx.update(vendorRegistrations).set({ feeChallanRaisedAt: null })
          .where(and(eq(vendorRegistrations.tenantId, TENANT_A), eq(vendorRegistrations.status, "approved"))),
      ),
    );
    expect(await challansFor(legacy)).toHaveLength(1); // the approval-time one

    const run = async () => {
      const r = await app.inject({ method: "POST", url: "/v1/vendor/licences/fee-challans/backfill", headers: hdr() });
      expect(r.statusCode).toBe(202);
      await drainQueue();
    };
    await run();
    const rows = await challansFor(legacy);
    expect(rows).toHaveLength(2);
    expect((rows[1]!.payload as { amountMinor: string }).amountMinor).toBe(String(calculateLicenceFeeMinor("food")));
    expect(await challansFor(paid)).toHaveLength(1);
    expect(await challansFor(licensed)).toHaveLength(1);

    await run(); // idempotent
    expect(await challansFor(legacy)).toHaveLength(2);

    const vendorOnly = await app.inject({
      method: "POST", url: "/v1/vendor/licences/fee-challans/backfill",
      headers: hdr(ACTOR_A, TENANT_A, ["vendor_user"]),
    });
    expect(vendorOnly.statusCode).toBe(403);
  });
});

describe("DEF-03 payment.confirmed hardening", () => {
  it("ignores a confirmation whose payload tenant differs from the message tenant", async () => {
    const regId = await approvedUnpaid();
    await confirmFeePaid(regId, "food", TENANT_A, { tenantId: "b2222222-0000-4000-8000-000000000002" });
    expect((await reg(regId)).feePaid).toBe(false);
  });
});
