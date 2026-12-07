/**
 * DEF-02 - a typed fee-payment reference must NEVER mark a trade fee PAID.
 * Only finance's `finance.payment.confirmed` event (bank-matched challan) can.
 *
 * DB + queue backed (same wiring as trade-lifecycle.test.ts): real Fastify app,
 * real consumers over MemoryQueue, real Postgres rows.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import {
  FINANCE_PAYMENT_CONFIRMED, buildPaymentConfirmedPayload, parsePaymentConfirmed,
} from "@civitasone/events";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { tenantScoped } from "../src/shared/tenant-queue.js";
import { registerApplicationConsumers } from "../src/modules/applications/consumer.js";

registerApplicationConsumers(tenantScoped(queue));

const T1 = "cccccccc-0000-4000-8000-000000000001";
const T2 = "dddddddd-0000-4000-8000-000000000002";
const ACTOR = "cccccccc-0000-4000-8000-0000000000ac";
const SECRET = process.env.JWT_SECRET as string;

const hdr = () => ({
  authorization: `Bearer ${signToken({ sub: ACTOR, roles: ["trade_admin"], tid: T1 } as never, SECRET)}`,
  "x-tenant-id": T1,
});
const drain = () => (queue as unknown as { drain: () => Promise<void> }).drain();

async function reset() {
  await sqlClient`TRUNCATE trade.trade_applications, _outbox.messages, _inbox.processed CASCADE`;
}
beforeAll(reset);
afterAll(async () => { await reset(); await sqlClient.end(); });

async function newSubmittedApplication() {
  const { buildApp } = await import("../src/app.js");
  const app = await buildApp();
  const created = await app.inject({
    method: "POST", url: "/v1/trade/applications", headers: hdr(),
    payload: {
      businessName: "Sharma General Store", tradeCategory: "retail", ownerName: "R. Sharma",
      premisesAddress: { line1: "12 MG Road", city: "Pune", pin: "411001" },
    },
  });
  const { id } = JSON.parse(created.body) as { id: string };
  await drain();
  await app.inject({ method: "POST", url: `/v1/trade/applications/${id}/submit`, headers: hdr() });
  await drain();
  return { app, id };
}

const row = async (id: string) => {
  // RLS is FORCEd on trade.*: read inside a transaction carrying the tenant GUC.
  const rows = await sqlClient.begin(async (q) => {
    await q`SELECT set_config('app.tenant_id', ${T1}, true)`;
    return q`SELECT fee_paid, fee_payment_status, fee_claimed_ref, fee_transaction_id, fee_minor FROM trade.trade_applications WHERE id = ${id}`;
  });
  return rows[0] as { fee_paid: boolean; fee_payment_status: string; fee_claimed_ref: string | null; fee_transaction_id: string | null; fee_minor: string };
};

const confirmEvent = (over: Record<string, unknown> & { sourceRef: string; amountMinor: string }, tenant = T1) =>
  queue.publish(FINANCE_PAYMENT_CONFIRMED, {
    messageId: randomUUID(), type: FINANCE_PAYMENT_CONFIRMED, tenantId: tenant, actorId: ACTOR,
    correlationId: randomUUID(), schemaVersion: "1.0",
    payload: buildPaymentConfirmedPayload({
      tenantId: tenant, challanId: randomUUID(), challanNo: "CHLN/2026-27/000001",
      sourceService: "trade", bankReference: "UTR123456789", ...over,
    }),
  });

describe("DEF-02 trade fee payment is confirmation-gated", () => {
  it("a typed/made-up transactionId leaves the fee UNPAID (pending_confirmation), never PAID", async () => {
    const { app, id } = await newSubmittedApplication();
    const res = await app.inject({
      method: "POST", url: `/v1/trade/applications/${id}/fee-payment`, headers: hdr(),
      payload: { transactionId: "MADE-UP-REF-0001" },
    });
    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.body).feePaymentStatus).toBe("pending_confirmation");
    await drain();

    const r = await row(id);
    expect(r.fee_paid).toBe(false);
    expect(r.fee_payment_status).toBe("pending_confirmation");
    expect(r.fee_claimed_ref).toBe("MADE-UP-REF-0001");
    expect(r.fee_transaction_id).toBeNull();
    await app.close();
  });

  it("a finance payment-confirmed event for the application DOES mark it paid, with the confirmed reference", async () => {
    const { app, id } = await newSubmittedApplication();
    await app.inject({ method: "POST", url: `/v1/trade/applications/${id}/fee-payment`, headers: hdr(), payload: { transactionId: "TYPED" } });
    await drain();
    const before = await row(id);

    await confirmEvent({ sourceRef: id, amountMinor: String(before.fee_minor) });
    await drain();

    const r = await row(id);
    expect(r.fee_paid).toBe(true);
    expect(r.fee_payment_status).toBe("paid");
    expect(r.fee_transaction_id).toBe("UTR123456789"); // the confirmed bank ref, not the typed one
    await app.close();
  });

  it("a confirmation with the wrong amount does NOT mark it paid", async () => {
    const { app, id } = await newSubmittedApplication();
    await confirmEvent({ sourceRef: id, amountMinor: "1" });
    await drain();
    const r = await row(id);
    expect(r.fee_paid).toBe(false);
    expect(r.fee_payment_status).not.toBe("paid");
    await app.close();
  });

  it("a confirmation addressed to another service, or another tenant, does NOT mark it paid", async () => {
    const { app, id } = await newSubmittedApplication();
    const fee = String((await row(id)).fee_minor);
    await confirmEvent({ sourceRef: id, amountMinor: fee, sourceService: "sewerage" });
    await confirmEvent({ sourceRef: id, amountMinor: fee }, T2);
    await drain();
    expect((await row(id)).fee_paid).toBe(false);
    await app.close();
  });

  it("a malformed confirmation payload is ignored (fail closed)", async () => {
    expect(parsePaymentConfirmed({ sourceService: "trade" })).toBeNull();
    expect(parsePaymentConfirmed({ tenantId: T1, challanId: "c", sourceService: "trade", sourceRef: "r", amountMinor: "-5" })).toBeNull();
    expect(parsePaymentConfirmed({ tenantId: T1, challanId: "c", sourceService: "trade", sourceRef: "r", amountMinor: "0" })).toBeNull();
    const { app, id } = await newSubmittedApplication();
    await queue.publish(FINANCE_PAYMENT_CONFIRMED, {
      messageId: randomUUID(), type: FINANCE_PAYMENT_CONFIRMED, tenantId: T1, actorId: ACTOR,
      correlationId: randomUUID(), schemaVersion: "1.0", payload: { sourceService: "trade", sourceRef: id },
    });
    await drain();
    expect((await row(id)).fee_paid).toBe(false);
    await app.close();
  });

  it("an already-paid fee cannot be re-claimed (409) and a duplicate confirmation is idempotent", async () => {
    const { app, id } = await newSubmittedApplication();
    const fee = String((await row(id)).fee_minor);
    await confirmEvent({ sourceRef: id, amountMinor: fee });
    await drain();
    await confirmEvent({ sourceRef: id, amountMinor: fee });
    await drain();
    expect((await row(id)).fee_paid).toBe(true);
    const again = await app.inject({ method: "POST", url: `/v1/trade/applications/${id}/fee-payment`, headers: hdr(), payload: { transactionId: "X" } });
    expect(again.statusCode).toBe(409);
    await app.close();
  });
});
