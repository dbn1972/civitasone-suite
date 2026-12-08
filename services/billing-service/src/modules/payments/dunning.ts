import { SYSTEM_ACTOR_ID } from "@civitasone/outbox";
import { runWithTenant } from "@civitasone/db";
import { randomUUID } from "node:crypto";
import { sql, eq, and, lt, inArray } from "drizzle-orm";
import { db, sqlClient } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { billingSubscriptions } from "../subscriptions/schema.js";
import { billingInvoices } from "../invoices/schema.js";
import * as invoiceRepo from "../invoices/repo.js";
import * as repo from "./repo.js";
import * as gateways from "../gateways/index.js";
import type { GatewayCaptureResult, GatewayOrder, OrderMetadata } from "../gateways/types.js";
import { SETTLEABLE_STATUSES } from "../invoice-ops/domain.js";

// ---------------------------------------------------------------------------
// Dunning (DEF-29): scheduler -> retry command -> REAL gateway charge -> recovered | exhausted
// -> subscription suspension (subscriptions/consumer.ts listens for dunningExhausted).
//
// Attempt rows live in payments.billing_dunning_attempts (raw SQL, schema is in the migrations).
// Attempt status lifecycle: retrying -> recovered (charge captured / invoice settled)
//                                    -> exhausted (final attempt's window elapsed unpaid).
// ---------------------------------------------------------------------------

const AUDIT_TOPIC = "audit.event.record";

interface DunningAttempt {
  id: string;
  tenant_id: string;
  subscription_id: string;
  invoice_id: string | null;
  attempt_number: number;
  status: string;
  next_retry_at: string | null;
  [key: string]: unknown;
}

export const MAX_RETRY_ATTEMPTS = 3;

/** Number of days after issuedAt before an invoice is considered overdue */
export const OVERDUE_GRACE_DAYS = 15;

/** Gap between attempts, and the window the final attempt gets before the subscription is suspended. */
export const RETRY_INTERVAL_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The minimal gateway surface dunning needs (default: the configured, circuit-broken, retried gateway). */
export interface DunningGateway {
  createOrder(amount: bigint, currency: string, metadata: OrderMetadata): Promise<GatewayOrder>;
  capturePayment(orderId: string): Promise<GatewayCaptureResult>;
}
const defaultGateway: DunningGateway = {
  createOrder: gateways.createOrder,
  capturePayment: gateways.capturePayment,
};

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

/** Tenants that have at least one active subscription (SELECT-only platform-bypass policy, migration 0027). */
export async function tenantsWithActiveSubscriptions(): Promise<string[]> {
  const rows = await sqlClient.begin(async (s) => {
    await s`SELECT set_config('app.platform_bypass', 'true', true)`;
    return s<Array<{ tenant_id: string }>>`
      SELECT DISTINCT tenant_id FROM subscriptions.billing_subscriptions WHERE status = 'active'`;
  });
  return rows.map((r) => r.tenant_id);
}

/**
 * Evaluates subscriptions that have overdue invoices and drives dunning. Called by the worker's
 * scheduled sweep (startDunningSweep).
 *
 * Per active subscription, for its oldest overdue (issued > OVERDUE_GRACE_DAYS ago, still unpaid) invoice:
 * 1. no attempt yet                         -> record attempt 1 and queue billing.dunning.retry
 * 2. attempt < MAX and next_retry_at passed -> record attempt n+1 and queue billing.dunning.retry
 * 3. attempt = MAX and its window elapsed   -> mark exhausted, emit billing.dunning.exhausted
 *    (with subscriptionId, which the subscriptions consumer uses to suspend)
 * 4. recovered / exhausted                  -> terminal, skipped.
 * Attempts + their commands/events are written in one transaction through the outbox.
 */
export async function evaluateOverdueSubscriptions(
  now: Date = new Date(),
): Promise<{ retried: number; exhausted: number; failedTenants: number }> {
  let retried = 0;
  let exhausted = 0;
  let failedTenants = 0;
  for (const tenantId of await tenantsWithActiveSubscriptions()) {
    try {
      const r = await runWithTenant(tenantId, () => evaluateTenant(tenantId, now));
      retried += r.retried;
      exhausted += r.exhausted;
    } catch {
      failedTenants++; // one tenant's failure must not stop the others; the next sweep retries it
    }
  }
  return { retried, exhausted, failedTenants };
}

async function evaluateTenant(tenantId: string, now: Date): Promise<{ retried: number; exhausted: number }> {
  let retried = 0;
  let exhausted = 0;
  const overdueCutoff = new Date(now.getTime() - OVERDUE_GRACE_DAYS * DAY_MS);

  const candidates = await db.transaction((tx) =>
    tx
      .select({
        subscriptionId: billingSubscriptions.id,
        invoiceId: billingInvoices.id,
        issuedAt: billingInvoices.issuedAt,
        totalMinor: billingInvoices.totalMinor,
        paidMinor: billingInvoices.paidMinor,
      })
      .from(billingSubscriptions)
      .innerJoin(billingInvoices, eq(billingInvoices.tenantId, billingSubscriptions.tenantId))
      .where(
        and(
          eq(billingSubscriptions.tenantId, tenantId),
          eq(billingSubscriptions.status, "active"),
          inArray(billingInvoices.status, [...SETTLEABLE_STATUSES]),
          lt(billingInvoices.issuedAt, overdueCutoff),
        ),
      ),
  );

  // One dunning track per subscription: its oldest invoice that still has an outstanding balance.
  const oldest = new Map<string, (typeof candidates)[number]>();
  for (const c of candidates) {
    if (c.totalMinor - c.paidMinor <= 0n) continue;
    const cur = oldest.get(c.subscriptionId);
    if (!cur || (c.issuedAt?.getTime() ?? 0) < (cur.issuedAt?.getTime() ?? 0)) oldest.set(c.subscriptionId, c);
  }

  for (const sub of oldest.values()) {
    const outcome = await db.transaction(async (tx) => {
      const rows = (await tx.execute<DunningAttempt>(
        sql`SELECT id, tenant_id, subscription_id, invoice_id, attempt_number, status, next_retry_at::text
            FROM payments.billing_dunning_attempts
            WHERE subscription_id = ${sub.subscriptionId} AND invoice_id = ${sub.invoiceId}
              AND tenant_id = ${tenantId}
            ORDER BY attempt_number DESC LIMIT 1`,
      )) as unknown as DunningAttempt[];
      const latest = rows[0] ?? null;

      const queueAttempt = async (attemptNumber: number): Promise<boolean> => {
        const id = randomUUID();
        const nextRetry = new Date(now.getTime() + RETRY_INTERVAL_DAYS * DAY_MS);
        const ins = (await tx.execute<{ id: string }>(
          sql`INSERT INTO payments.billing_dunning_attempts
              (id, tenant_id, subscription_id, invoice_id, attempt_number, status, next_retry_at, created_by, updated_by)
              VALUES (${id}, ${tenantId}, ${sub.subscriptionId}, ${sub.invoiceId}, ${attemptNumber}, 'retrying',
                      ${nextRetry.toISOString()}, ${SYSTEM_ACTOR_ID}, ${SYSTEM_ACTOR_ID})
              ON CONFLICT DO NOTHING RETURNING id`,
        )) as unknown as Array<{ id: string }>;
        if (ins.length === 0) return false; // another sweep instance already queued this attempt
        await enqueue(tx, {
          topic: COMMANDS.dunningRetry, eventType: COMMANDS.dunningRetry,
          tenantId, actorId: SYSTEM_ACTOR_ID, correlationId: id,
          payload: { subscriptionId: sub.subscriptionId, invoiceId: sub.invoiceId, attemptNumber },
        });
        return true;
      };

      if (!latest) return (await queueAttempt(1)) ? "retried" : "none";
      if (latest.status === "exhausted" || latest.status === "recovered") return "none";

      const retryAt = latest.next_retry_at ? new Date(latest.next_retry_at) : null;
      if (!retryAt || retryAt > now) return "none";

      if (latest.attempt_number < MAX_RETRY_ATTEMPTS) {
        return (await queueAttempt(latest.attempt_number + 1)) ? "retried" : "none";
      }

      // Final attempt had its full window and the invoice is still unpaid -> exhausted.
      const upd = (await tx.execute<{ id: string }>(
        sql`UPDATE payments.billing_dunning_attempts
            SET status = 'exhausted', updated_at = now()
            WHERE id = ${latest.id} AND status = 'retrying' RETURNING id`,
      )) as unknown as Array<{ id: string }>;
      if (upd.length === 0) return "none";
      await enqueue(tx, {
        topic: EVENTS.dunningExhausted, eventType: EVENTS.dunningExhausted,
        tenantId, actorId: SYSTEM_ACTOR_ID, correlationId: latest.id,
        payload: {
          subscriptionId: sub.subscriptionId,
          invoiceId: sub.invoiceId,
          tenantId,
          attempts: latest.attempt_number,
          reason: "max_retries_exhausted",
        },
      });
      return "exhausted";
    });
    if (outcome === "retried") retried++;
    else if (outcome === "exhausted") exhausted++;
  }
  return { retried, exhausted };
}

/** Interval timer (same pattern as startReminderSweep). Default hourly; BILLING_DUNNING_SWEEP_MS overrides. */
export function startDunningSweep(
  log: { error: (o: unknown, m: string) => void },
  intervalMs = Number(process.env.BILLING_DUNNING_SWEEP_MS ?? 3_600_000),
): NodeJS.Timeout {
  let running = false;
  const tick = (): void => {
    if (running) return;
    running = true;
    void evaluateOverdueSubscriptions()
      .then((r) => { if (r.failedTenants > 0) log.error({ failedTenants: r.failedTenants }, "dunning sweep: tenant(s) failed"); })
      .catch((err) => log.error({ err }, "dunning sweep failed"))
      .finally(() => { running = false; });
  };
  const timer = setInterval(tick, intervalMs);
  setTimeout(tick, 30_000).unref(); // first pass shortly after boot, not an hour later
  return timer;
}

// ---------------------------------------------------------------------------
// Retry handler: actually charge through the payment gateway
// ---------------------------------------------------------------------------

export interface DunningRetryMsg {
  messageId: string;
  tenantId: string;
  correlationId: string;
  payload: { subscriptionId: string; invoiceId: string; attemptNumber: number };
}

export type DunningRetryResult = "skipped" | "recovered" | "failed";

/**
 * Charges the invoice's outstanding balance through the configured gateway (createOrder + capture).
 * Charging is at-most-once: the message is claimed (markProcessed) in its own transaction BEFORE the
 * network call, so a redelivery can never double-charge; a crash in between just leaves the attempt
 * open and the scheduler issues the next one. A captured charge records the payment, settles the invoice
 * and marks the attempt recovered; anything else records the failure on the attempt (never reported as success).
 */
export async function processDunningRetry(
  msg: DunningRetryMsg,
  gateway: DunningGateway = defaultGateway,
): Promise<DunningRetryResult> {
  const { subscriptionId, invoiceId, attemptNumber } = msg.payload;
  const tenantId = msg.tenantId;

  const markAttempt = (tx: Pick<typeof db, "execute">, status: string, reason: string | null) =>
    tx.execute(
      sql`UPDATE payments.billing_dunning_attempts
          SET status = ${status}, failure_reason = ${reason}, updated_at = now()
          WHERE tenant_id = ${tenantId} AND subscription_id = ${subscriptionId}
            AND invoice_id = ${invoiceId} AND attempt_number = ${attemptNumber}
            AND status = 'retrying'`,
    );

  // 1. claim + decide
  const target = await db.transaction(async (tx) => {
    if (!(await markProcessed(tx, msg.messageId))) return null; // redelivery -> no-op
    const inv = await invoiceRepo.findByIdTx(tx, invoiceId);
    if (!inv || inv.tenantId !== tenantId) return null;
    const outstanding = inv.totalMinor - inv.paidMinor;
    if (!(SETTLEABLE_STATUSES as readonly string[]).includes(inv.status) || outstanding <= 0n) {
      await markAttempt(tx, "recovered", null); // settled meanwhile
      return null;
    }
    return { outstanding, currency: inv.currency };
  });
  if (!target) return "skipped";

  // 2. the real charge (outside any DB transaction)
  let captured: GatewayCaptureResult | null = null;
  let orderId = "";
  let failure: string | null = null;
  try {
    const order = await gateway.createOrder(target.outstanding, target.currency, { tenantId, subscriptionId, invoiceId });
    orderId = order.gatewayOrderId;
    const cap = await gateway.capturePayment(order.gatewayOrderId);
    if (cap.status === "captured" && cap.capturedAmount > 0n) captured = cap;
    else failure = cap.errorMessage ?? cap.errorCode ?? "gateway did not capture payment";
  } catch (err) {
    failure = err instanceof Error ? err.message : "gateway error";
  }

  // 3. record the outcome
  if (!captured) {
    await db.transaction(async (tx) => {
      await markAttempt(tx, "retrying", (failure ?? "charge failed").slice(0, 500));
      await enqueue(tx, {
        topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId, actorId: SYSTEM_ACTOR_ID, correlationId: msg.correlationId,
        payload: { service: "billing", action: "dunning_retry", resourceType: "invoice", resourceId: invoiceId, outcome: "failed", attempt: attemptNumber, error: failure },
      });
    });
    return "failed";
  }

  const paymentId = randomUUID();
  const amount = captured.capturedAmount;
  await db.transaction(async (tx) => {
    const receiptNo = `RCPT-${new Date().getUTCFullYear()}-${paymentId.slice(0, 8).toUpperCase()}`;
    await repo.insertPayment(tx, {
      id: paymentId, tenantId, invoiceId, amountMinor: amount, method: "gateway", status: "completed",
      receiptNo, reference: orderId, createdBy: SYSTEM_ACTOR_ID, updatedBy: SYSTEM_ACTOR_ID,
    });
    await repo.insertGatewayTxn(tx, {
      id: randomUUID(), tenantId, paymentId, gateway: captured.gateway, gatewayRef: orderId,
      status: "captured", createdBy: SYSTEM_ACTOR_ID, updatedBy: SYSTEM_ACTOR_ID,
    });
    const updated = await invoiceRepo.applyPaymentGuarded(tx, invoiceId, amount, SYSTEM_ACTOR_ID);
    if (!updated) throw new Error(`PAYMENT_NOT_APPLIED: bill ${invoiceId} not payable or overpaid`);
    await enqueue(tx, {
      topic: EVENTS.paymentReceived, eventType: EVENTS.paymentReceived, tenantId, actorId: SYSTEM_ACTOR_ID, correlationId: msg.correlationId,
      payload: { paymentId, invoiceId, amountMinor: amount.toString(), receiptNo },
    });
    if (updated.status === "paid") {
      await enqueue(tx, {
        topic: EVENTS.invoicePaid, eventType: EVENTS.invoicePaid, tenantId, actorId: SYSTEM_ACTOR_ID, correlationId: msg.correlationId,
        payload: { invoiceId, totalMinor: updated.totalMinor.toString() },
      });
      await markAttempt(tx, "recovered", null);
    } else {
      await markAttempt(tx, "retrying", "partially captured");
    }
    await enqueue(tx, {
      topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId, actorId: SYSTEM_ACTOR_ID, correlationId: msg.correlationId,
      payload: { service: "billing", action: "dunning_retry", resourceType: "invoice", resourceId: invoiceId, outcome: "success", attempt: attemptNumber },
    });
  });
  return "recovered";
}
