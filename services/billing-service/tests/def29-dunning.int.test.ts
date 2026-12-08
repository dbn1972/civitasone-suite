/**
 * DEF-29: dunning really runs. Scheduler -> retry charges via the (mocked) gateway -> exhausted
 * event carries subscriptionId -> subscription is suspended. Real Postgres (non-superuser billing_svc, RLS on).
 */
import { describe, it, expect, vi, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";

const DSN = process.env["DATABASE_URL"] ?? "";
async function probe(): Promise<boolean> {
  const c = postgres(DSN, { max: 1, connect_timeout: 2, idle_timeout: 1, onnotice: () => {} });
  try { await c`SELECT 1 FROM payments.billing_dunning_attempts LIMIT 1`; return true; } catch { return false; }
  finally { await c.end({ timeout: 1 }).catch(() => undefined); }
}
if (!(DSN !== "" && (await probe()))) throw new Error("def29: Postgres not reachable; point DATABASE_URL at a disposable Postgres with billing migrations applied");

const { db, sqlClient } = await import("../src/shared/db.js");
const { runWithTenant } = await import("@civitasone/db");
const { evaluateOverdueSubscriptions, processDunningRetry, startDunningSweep, MAX_RETRY_ATTEMPTS } =
  await import("../src/modules/payments/dunning.js");
const { registerSubscriptionsConsumers } = await import("../src/modules/subscriptions/consumer.js");
const { COMMANDS, EVENTS } = await import("../src/topics.js");

const ACTOR = "00000000-0000-0000-0000-000000000001";
const DAY = 86_400_000;
const as = <T>(t: string, fn: () => Promise<T>): Promise<T> => Promise.resolve(runWithTenant(t, fn));
const q = <T = Record<string, unknown>>(t: string, s: ReturnType<typeof sql>): Promise<T[]> =>
  as(t, () => db.transaction(async (tx) => (await tx.execute(s)) as unknown as T[]));

const tenants: string[] = [];
async function seed(opts: { issuedDaysAgo?: number; total?: bigint } = {}) {
  const t = randomUUID(); tenants.push(t);
  const sub = randomUUID(); const inv = randomUUID();
  await q(t, sql`INSERT INTO subscriptions.billing_subscriptions (id, tenant_id, plan_id, status, created_by, updated_by)
                 VALUES (${sub}, ${t}, ${randomUUID()}, 'active', ${ACTOR}, ${ACTOR})`);
  await q(t, sql`INSERT INTO invoices.billing_invoices (id, tenant_id, period_month, status, total_minor, issued_at, created_by, updated_by)
                 VALUES (${inv}, ${t}, '2026-01', 'issued', ${(opts.total ?? 100000n).toString()}, ${new Date(Date.now() - (opts.issuedDaysAgo ?? 20) * DAY).toISOString()}, ${ACTOR}, ${ACTOR})`);
  return { t, sub, inv };
}
const outbox = (t: string, topic: string) =>
  q<{ payload: Record<string, unknown>; correlation_id: string; id: string }>(t, sql`SELECT id, payload, correlation_id FROM _outbox.messages WHERE tenant_id = ${t} AND topic = ${topic} ORDER BY created_at`);
const attempts = (t: string) =>
  q<{ attempt_number: number; status: string; failure_reason: string | null }>(t, sql`SELECT attempt_number, status, failure_reason FROM payments.billing_dunning_attempts WHERE tenant_id = ${t} ORDER BY attempt_number`);
const invoiceOf = (t: string, id: string) =>
  q<{ status: string; paid_minor: string }>(t, sql`SELECT status, paid_minor::text FROM invoices.billing_invoices WHERE id = ${id}`).then((r) => r[0]!);

const okGateway = () => ({
  createOrder: vi.fn(async (amount: bigint, currency: string, metadata: Record<string, string | undefined>) => ({
    gatewayOrderId: "order_1", gateway: "razorpay" as const, amount, currency, status: "created" as const,
    metadata: metadata as never, createdAt: new Date().toISOString(),
  })),
  capturePayment: vi.fn(async (orderId: string) => ({
    gatewayOrderId: orderId, gateway: "razorpay" as const, capturedAmount: 100000n, currency: "INR",
    status: "captured" as const, capturedAt: new Date().toISOString(),
  })),
});
const retryMsg = (s: { t: string; sub: string; inv: string }, n: number, messageId = randomUUID()) => ({
  messageId, tenantId: s.t, correlationId: "c", payload: { subscriptionId: s.sub, invoiceId: s.inv, attemptNumber: n },
});

afterAll(async () => {
  // leave the shared test DB as found (other suites re-create constraints over billing_payments)
  for (const t of tenants) {
    await q(t, sql`DELETE FROM payments.billing_gateway_txns WHERE tenant_id = ${t}`).catch(() => undefined);
    await q(t, sql`DELETE FROM payments.billing_payments WHERE tenant_id = ${t}`).catch(() => undefined);
    await q(t, sql`DELETE FROM payments.billing_dunning_attempts WHERE tenant_id = ${t}`).catch(() => undefined);
    await q(t, sql`DELETE FROM invoices.billing_invoices WHERE tenant_id = ${t}`).catch(() => undefined);
    await q(t, sql`DELETE FROM subscriptions.billing_subscriptions WHERE tenant_id = ${t}`).catch(() => undefined);
    await q(t, sql`DELETE FROM _outbox.messages WHERE tenant_id = ${t}`).catch(() => undefined);
  }
  await sqlClient.end({ timeout: 5 }).catch(() => undefined);
});

describe("DEF-29 dunning (real Postgres)", () => {
  it("scheduler queues attempt 1 for an overdue active subscription (and not for a fresh invoice)", async () => {
    const overdue = await seed({ issuedDaysAgo: 20 });
    const fresh = await seed({ issuedDaysAgo: 2 });
    const r = await evaluateOverdueSubscriptions();
    expect(r.retried).toBeGreaterThanOrEqual(1);
    expect(await attempts(overdue.t)).toMatchObject([{ attempt_number: 1, status: "retrying" }]);
    const cmds = await outbox(overdue.t, COMMANDS.dunningRetry);
    expect(cmds).toHaveLength(1);
    expect(cmds[0]!.payload).toMatchObject({ subscriptionId: overdue.sub, invoiceId: overdue.inv, attemptNumber: 1 });
    expect(await attempts(fresh.t)).toEqual([]);
    // idempotent: a second sweep inside the retry window queues nothing more
    await evaluateOverdueSubscriptions();
    expect(await attempts(overdue.t)).toHaveLength(1);
  });

  it("retry handler really charges through the gateway, settles the invoice, marks recovered", async () => {
    const s = await seed();
    await evaluateOverdueSubscriptions();
    const gw = okGateway();
    expect(await as(s.t, () => processDunningRetry(retryMsg(s, 1), gw))).toBe("recovered");
    expect(gw.createOrder).toHaveBeenCalledWith(100000n, "INR", expect.objectContaining({ tenantId: s.t, invoiceId: s.inv, subscriptionId: s.sub }));
    expect(gw.capturePayment).toHaveBeenCalledWith("order_1");
    expect(await invoiceOf(s.t, s.inv)).toMatchObject({ status: "paid", paid_minor: "100000" });
    expect((await attempts(s.t))[0]).toMatchObject({ status: "recovered" });
    expect(await outbox(s.t, EVENTS.invoicePaid)).toHaveLength(1);
    // a recovered invoice is no longer dunned
    await evaluateOverdueSubscriptions();
    expect(await attempts(s.t)).toHaveLength(1);
  });

  it("redelivery of the same retry message never charges twice", async () => {
    const s = await seed();
    await evaluateOverdueSubscriptions();
    const gw = okGateway(); const m = retryMsg(s, 1);
    await as(s.t, () => processDunningRetry(m, gw));
    expect(await as(s.t, () => processDunningRetry(m, gw))).toBe("skipped");
    expect(gw.createOrder).toHaveBeenCalledTimes(1);
  });

  it("a failed charge is recorded as a failure, never as success; invoice stays unpaid", async () => {
    const s = await seed();
    await evaluateOverdueSubscriptions();
    const gw = okGateway();
    gw.capturePayment.mockRejectedValueOnce(new Error("No payment found for order"));
    expect(await as(s.t, () => processDunningRetry(retryMsg(s, 1), gw))).toBe("failed");
    expect((await attempts(s.t))[0]).toMatchObject({ status: "retrying", failure_reason: "No payment found for order" });
    expect(await invoiceOf(s.t, s.inv)).toMatchObject({ status: "issued", paid_minor: "0" });
    expect(await outbox(s.t, EVENTS.dunningExhausted)).toHaveLength(0); // handler no longer emits exhausted
  });

  it("exhaustion: after the final attempt's window, event carries subscriptionId and the subscription is suspended", async () => {
    const s = await seed();
    // attempts 1..MAX queued; fast-forward by evaluating at future times
    let now = Date.now();
    for (let n = 1; n <= MAX_RETRY_ATTEMPTS; n++) {
      await evaluateOverdueSubscriptions(new Date(now));
      expect(await attempts(s.t)).toHaveLength(n);
      now += 4 * DAY;
    }
    const r = await evaluateOverdueSubscriptions(new Date(now));
    expect(r.exhausted).toBeGreaterThanOrEqual(1);
    expect((await attempts(s.t)).at(-1)).toMatchObject({ attempt_number: MAX_RETRY_ATTEMPTS, status: "exhausted" });
    const ev = await outbox(s.t, EVENTS.dunningExhausted);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload).toMatchObject({ subscriptionId: s.sub, invoiceId: s.inv, attempts: MAX_RETRY_ATTEMPTS });

    // the subscriptions consumer turns that event into a real suspension
    const handlers = new Map<string, (m: unknown) => Promise<void>>();
    registerSubscriptionsConsumers({ subscribe: (t: string, h: never) => { handlers.set(t, h); }, publish: async () => undefined } as unknown as Queue);
    await as(s.t, () => handlers.get(EVENTS.dunningExhausted)!({
      messageId: randomUUID(), tenantId: s.t, actorId: ACTOR, correlationId: "c", payload: ev[0]!.payload,
    }));
    const [sub] = await q<{ status: string }>(s.t, sql`SELECT status FROM subscriptions.billing_subscriptions WHERE id = ${s.sub}`);
    expect(sub!.status).toBe("suspended");
  });

  it("suspension is skipped when the invoice was paid in the meantime", async () => {
    const s = await seed();
    await q(s.t, sql`UPDATE invoices.billing_invoices SET status = 'paid', paid_minor = total_minor WHERE id = ${s.inv}`);
    const handlers = new Map<string, (m: unknown) => Promise<void>>();
    registerSubscriptionsConsumers({ subscribe: (t: string, h: never) => { handlers.set(t, h); }, publish: async () => undefined } as unknown as Queue);
    await as(s.t, () => handlers.get(EVENTS.dunningExhausted)!({
      messageId: randomUUID(), tenantId: s.t, actorId: ACTOR, correlationId: "c",
      payload: { subscriptionId: s.sub, invoiceId: s.inv, attempts: 3 },
    }));
    const [sub] = await q<{ status: string }>(s.t, sql`SELECT status FROM subscriptions.billing_subscriptions WHERE id = ${s.sub}`);
    expect(sub!.status).toBe("active");
  });

  it("the sweep timer actually fires the scheduler", async () => {
    const s = await seed();
    const timer = startDunningSweep({ error: () => undefined }, 50);
    try {
      for (let i = 0; i < 60 && (await attempts(s.t)).length === 0; i++) await new Promise((r) => setTimeout(r, 100));
      expect(await attempts(s.t)).toHaveLength(1);
    } finally { clearInterval(timer); }
  });
});
