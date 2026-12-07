/**
 * DEF-07: a plan upgrade creates a REAL gateway order, stays PENDING, and activates ONLY on a signature-verified,
 * amount-matching payment confirmation -- exactly once. Real Postgres, real consumers, real routes; the gateway HTTP
 * call is mocked (no network).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { createHmac, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { queue as infraQueue } from "../src/shared/infra.js";
import { db } from "../src/shared/db.js";
import { plans } from "../src/modules/plans/schema.js";
import { subscriptions, planUpgrades, upgradeOrphanPayments } from "../src/modules/subscriptions/schema.js";
import { registerSubscriptionConsumers } from "../src/modules/subscriptions/consumer.js";
import { outboxMessages } from "../src/shared/outbox.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const WH_SECRET = "whsec_test_only_not_a_real_secret";
const T = randomUUID();
const ADMIN = randomUUID();
const SMALL = randomUUID();
const BIG = randomUUID();
const SUB = randomUUID();
// unique per test: the webhook messageId is derived from (event, payment, order), and _inbox.processed outlives a run
let ORDER_ID = "";
let PAY_ID = "";
const tok = () => signToken({ sub: ADMIN, tid: T, roles: ["tenant_admin"], sid: "s1" }, SECRET);

let app: FastifyInstance;
let fetchMock: ReturnType<typeof vi.fn>;

const sign = (raw: string, secret = WH_SECRET) => createHmac("sha256", secret).update(raw).digest("hex");
function webhookBody(over: { event?: string; orderId?: string; paymentId?: string; amount?: number; currency?: string; status?: string; tenantId?: string; purpose?: string } = {}) {
  return JSON.stringify({
    event: over.event ?? "payment.captured",
    payload: { payment: { entity: {
      id: over.paymentId ?? PAY_ID, order_id: over.orderId ?? ORDER_ID, amount: over.amount ?? 4_000_000, currency: over.currency ?? "INR",
      status: over.status ?? "captured", notes: { tenantId: over.tenantId ?? T, purpose: over.purpose ?? "plan_upgrade" },
    } } },
  });
}
const postWebhook = (raw: string, sig: string | undefined) =>
  app.inject({ method: "POST", url: "/v1/tenant/webhooks/razorpay", headers: { "content-type": "application/json", ...(sig ? { "x-razorpay-signature": sig } : {}) }, payload: raw });
const initiate = () => app.inject({ method: "POST", url: "/v1/tenant/subscription/upgrade", headers: { authorization: `Bearer ${tok()}` }, payload: { targetPlanId: BIG, paymentMethod: "razorpay" } });

const upgrades = () => runWithTenant(T, () => db.transaction((tx) => tx.select().from(planUpgrades).where(eq(planUpgrades.tenantId, T))));
const sub = async () => (await runWithTenant(T, () => db.transaction((tx) => tx.select().from(subscriptions).where(eq(subscriptions.id, SUB)))))[0]!;
const outboxTopics = async () => (await runWithTenant(T, () => db.transaction((tx) => tx.select().from(outboxMessages).where(eq(outboxMessages.tenantId, T))))).map((m) => m.topic);

async function wipe() {
  await runWithTenant(T, () => db.transaction(async (tx) => {
    await tx.delete(planUpgrades).where(eq(planUpgrades.tenantId, T));
    await tx.delete(upgradeOrphanPayments).where(eq(upgradeOrphanPayments.tenantId, T));
    await tx.delete(subscriptions).where(eq(subscriptions.tenantId, T));
    await tx.delete(plans).where(eq(plans.tenantId, T));
    await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, T));
  }));
}
const plan = (id: string, code: string, price: bigint) => ({ id, tenantId: T, code, name: code, edition: "psu" as const, maxUsers: 100, maxStorageGb: 50, priceMinor: price, createdBy: ADMIN, updatedBy: ADMIN });

describe("DEF-07 plan upgrade requires a confirmed payment", () => {
  beforeAll(async () => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_key";
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = WH_SECRET;
    registerSubscriptionConsumers(infraQueue);
    await infraQueue.start();
    app = await buildApp();
  });
  afterAll(async () => { await wipe(); await app.close(); });
  beforeEach(async () => {
    await wipe();
    ORDER_ID = "order_" + randomUUID().replace(/-/g, "").slice(0, 14);
    PAY_ID = "pay_" + randomUUID().replace(/-/g, "").slice(0, 14);
    process.env.RAZORPAY_WEBHOOK_SECRET = WH_SECRET;
    await runWithTenant(T, () => db.transaction(async (tx) => {
      await tx.insert(plans).values([plan(SMALL, "SMALL", 1_000_000n), plan(BIG, "BIG", 5_000_000n)]);
      await tx.insert(subscriptions).values({ id: SUB, tenantId: T, planId: SMALL, status: "active", startDate: new Date(), currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 86400_000 * 20), createdBy: ADMIN, updatedBy: ADMIN });
    }));
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: ORDER_ID, amount: 4_000_000, currency: "INR", receipt: "r", status: "created" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  async function startUpgrade() {
    const r = await initiate();
    expect(r.statusCode).toBe(202);
    await infraQueue.drain();
    return r.json();
  }

  it("creates a REAL gateway order and leaves the upgrade PENDING with the plan unchanged", async () => {
    const body = await startUpgrade();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toMatch(/\/orders$/);
    expect(String(init.body)).toContain('"amount":4000000'); // price difference, exact integer
    expect(body.razorpayOrderId).toBe(ORDER_ID); // the id the gateway issued, not a local fabrication
    const [row] = await upgrades();
    expect(row).toMatchObject({ status: "pending_payment", gatewayOrderId: ORDER_ID, amountMinor: 4_000_000n, targetPlanId: BIG });
    expect((await sub()).planId).toBe(SMALL);
  });

  it("does not create an order when the gateway is not configured (fail closed)", async () => {
    const saved = process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_ID;
    try {
      const r = await initiate();
      expect(r.statusCode).toBe(503);
      expect(await upgrades()).toHaveLength(0);
    } finally { process.env.RAZORPAY_KEY_ID = saved; }
  });

  it("rejects an unsigned, wrongly-signed, or unconfigured webhook and activates nothing", async () => {
    await startUpgrade();
    const raw = webhookBody();
    expect((await postWebhook(raw, undefined)).statusCode).toBe(400);
    expect((await postWebhook(raw, sign(raw, "attacker-secret"))).statusCode).toBe(401);
    expect((await postWebhook(raw, "deadbeef")).statusCode).toBe(401);
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    expect((await postWebhook(raw, sign(raw))).statusCode).toBe(503);
    await infraQueue.drain();
    expect((await upgrades())[0]!.status).toBe("pending_payment");
    expect((await sub()).planId).toBe(SMALL);
  });

  it("a valid webhook activates the plan exactly once; a replay does not double-activate", async () => {
    await startUpgrade();
    const raw = webhookBody();
    expect((await postWebhook(raw, sign(raw))).statusCode).toBe(200);
    await infraQueue.drain();
    expect((await upgrades())[0]).toMatchObject({ status: "activated", gatewayPaymentId: PAY_ID });
    const after = await sub();
    expect(after.planId).toBe(BIG);

    // replay of the same event, and the second event the gateway sends for the same payment
    expect((await postWebhook(raw, sign(raw))).statusCode).toBe(200);
    const raw2 = webhookBody({ event: "order.paid" });
    expect((await postWebhook(raw2, sign(raw2))).statusCode).toBe(200);
    await infraQueue.drain();
    const again = await sub();
    expect(again.planId).toBe(BIG);
    expect(again.version).toBe(after.version);
    expect((await outboxTopics()).filter((t) => t === "tenant.subscription.upgraded")).toHaveLength(1);
  });

  it("a payment for the wrong amount or an uncaptured/unknown payment activates nothing", async () => {
    await startUpgrade();
    for (const raw of [
      webhookBody({ amount: 100 }),
      webhookBody({ status: "failed" }),
      webhookBody({ event: "payment.failed" }),
      webhookBody({ purpose: "something_else" }),
    ]) {
      expect((await postWebhook(raw, sign(raw))).statusCode).toBe(200);
    }
    await infraQueue.drain();
    expect((await upgrades())[0]!.status).toBe("pending_payment");
    expect((await sub()).planId).toBe(SMALL);
  });

  it("the activation path cannot be reached without a webhook: the initiate route and consumer never change the plan", async () => {
    await startUpgrade();
    await infraQueue.drain();
    expect((await sub()).planId).toBe(SMALL);
    // a confirmation for an order we never created cannot activate anything
    const raw = webhookBody({ orderId: "order_Unknown", paymentId: "pay_x" });
    expect((await postWebhook(raw, sign(raw))).statusCode).toBe(200);
    expect((await sub()).planId).toBe(SMALL);
  });

  it("refuses non-gateway payment methods and non-upgrades", async () => {
    const bank = await app.inject({ method: "POST", url: "/v1/tenant/subscription/upgrade", headers: { authorization: `Bearer ${tok()}` }, payload: { targetPlanId: BIG, paymentMethod: "bank_transfer" } });
    expect(bank.statusCode).toBe(422);
    const same = await app.inject({ method: "POST", url: "/v1/tenant/subscription/upgrade", headers: { authorization: `Bearer ${tok()}` }, payload: { targetPlanId: SMALL, paymentMethod: "razorpay" } });
    expect(same.statusCode).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const tokFor = (roles: string[]) => signToken({ sub: ADMIN, tid: T, roles, sid: "s1" }, SECRET);
  it("the legacy no-payment upgrade route is platform-only: tenant_admin gets 403 and the plan is untouched", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/subscriptions/${SUB}/upgrade`, headers: { authorization: `Bearer ${tokFor(["tenant_admin"])}` }, payload: { newPlanId: BIG } });
    expect(r.statusCode).toBe(403);
    await infraQueue.drain();
    expect((await sub()).planId).toBe(SMALL);
    const ok = await app.inject({ method: "POST", url: `/v1/subscriptions/${SUB}/upgrade`, headers: { authorization: `Bearer ${tokFor(["platform_admin"])}` }, payload: { newPlanId: BIG } });
    expect(ok.statusCode).toBe(202);
  });

  it("a cancelled subscription cannot start an upgrade (409), so it cannot pay into paid_unapplied", async () => {
    await runWithTenant(T, () => db.transaction((tx) => tx.update(subscriptions).set({ status: "cancelled" }).where(eq(subscriptions.id, SUB))));
    const r = await initiate();
    expect(r.statusCode).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("subscription cancelled AFTER initiate: payment is recorded paid_unapplied with its own event, plan unchanged", async () => {
    await startUpgrade();
    await runWithTenant(T, () => db.transaction((tx) => tx.update(subscriptions).set({ status: "cancelled" }).where(eq(subscriptions.id, SUB))));
    const raw = webhookBody();
    expect((await postWebhook(raw, sign(raw))).statusCode).toBe(200);
    await infraQueue.drain();
    expect((await upgrades())[0]).toMatchObject({ status: "paid_unapplied", gatewayPaymentId: PAY_ID });
    expect((await sub()).planId).toBe(SMALL);
    const topics = await outboxTopics();
    expect(topics).toContain("tenant.subscription.upgrade_paid_unapplied");
    expect(topics).not.toContain("tenant.subscription.upgraded");
  });

  it("a captured payment for an order with no upgrade row is recorded as an orphan (durable row + event), not retried", async () => {
    const raw = webhookBody({ orderId: "order_orphan_" + randomUUID().slice(0, 8) });
    expect((await postWebhook(raw, sign(raw))).statusCode).toBe(200);
    await infraQueue.drain();
    const orphans = await runWithTenant(T, () => db.transaction((tx) => tx.select().from(upgradeOrphanPayments).where(eq(upgradeOrphanPayments.tenantId, T))));
    expect(orphans).toHaveLength(1);
    expect(orphans[0]).toMatchObject({ gatewayPaymentId: PAY_ID, amountMinor: 4_000_000n, status: "open" });
    expect(await outboxTopics()).toContain("tenant.subscription.upgrade_orphan_payment");
    expect((await sub()).planId).toBe(SMALL);
    expect((await postWebhook(raw, sign(raw))).statusCode).toBe(200); // replay: still one row
    await infraQueue.drain();
    expect(await runWithTenant(T, () => db.transaction((tx) => tx.select().from(upgradeOrphanPayments).where(eq(upgradeOrphanPayments.tenantId, T))))).toHaveLength(1);
  });
});
