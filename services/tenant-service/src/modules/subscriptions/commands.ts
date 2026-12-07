/**
 * Subscription command handlers (WRITE PATH).
 * Validate → publish command → return 202. Consumer does the durable DB write.
 */
import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import type {
  CreateSubscriptionBody,
  UpgradeSubscriptionBody,
  CancelSubscriptionBody,
  RenewSubscriptionBody,
  SuspendSubscriptionBody,
} from "./validators.js";
import type { SubscriptionView } from "./repo.js";
import * as repo from "./repo.js";
import * as plansRepo from "../plans/repo.js";
import * as razorpay from "../../shared/razorpay.js";
import { HttpError } from "../../shared/context.js";

export type Accepted = { id: string; status: string; correlationId: string };

const RESOURCE = "subscription";

export async function subscriptionCreate(ctx: RequestContext, body: CreateSubscriptionBody): Promise<Accepted> {
  const id = randomUUID();
  const projected: SubscriptionView = {
    id,
    tenantId: body.tenantId,
    planId: body.planId,
    status: "trial",
    startDate: new Date(body.startDate),
    endDate: null,
    trialEndsAt: body.trialEndsAt ? new Date(body.trialEndsAt) : null,
    currentPeriodStart: new Date(body.currentPeriodStart),
    currentPeriodEnd: new Date(body.currentPeriodEnd),
    cancelledAt: null,
    cancelReason: null,
    version: 1,
  };
  await cache.put(cache.makeKey(ctx.tenantId, RESOURCE, id), projected);

  await queue.publish(COMMANDS.subscriptionCreate, {
    messageId: id,
    type: COMMANDS.subscriptionCreate,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: projected,
  });

  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function subscriptionUpgrade(ctx: RequestContext, subscriptionId: string, body: UpgradeSubscriptionBody): Promise<Accepted> {
  await queue.publish(COMMANDS.subscriptionUpgrade, {
    messageId: randomUUID(),
    type: COMMANDS.subscriptionUpgrade,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { id: subscriptionId, newPlanId: body.newPlanId, effectiveDate: body.effectiveDate ?? null },
  });
  return { id: subscriptionId, status: "accepted", correlationId: ctx.correlationId };
}

export async function subscriptionCancel(ctx: RequestContext, subscriptionId: string, body: CancelSubscriptionBody): Promise<Accepted> {
  await queue.publish(COMMANDS.subscriptionCancel, {
    messageId: randomUUID(),
    type: COMMANDS.subscriptionCancel,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { id: subscriptionId, reason: body.reason, immediate: body.immediate },
  });
  return { id: subscriptionId, status: "accepted", correlationId: ctx.correlationId };
}

export async function subscriptionRenew(ctx: RequestContext, subscriptionId: string, body: RenewSubscriptionBody): Promise<Accepted> {
  await queue.publish(COMMANDS.subscriptionRenew, {
    messageId: randomUUID(),
    type: COMMANDS.subscriptionRenew,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { id: subscriptionId, newPeriodStart: body.newPeriodStart, newPeriodEnd: body.newPeriodEnd },
  });
  return { id: subscriptionId, status: "accepted", correlationId: ctx.correlationId };
}

export async function subscriptionSuspend(ctx: RequestContext, subscriptionId: string, body: SuspendSubscriptionBody): Promise<Accepted> {
  await queue.publish(COMMANDS.subscriptionSuspend, {
    messageId: randomUUID(),
    type: COMMANDS.subscriptionSuspend,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { id: subscriptionId, reason: body.reason },
  });
  return { id: subscriptionId, status: "accepted", correlationId: ctx.correlationId };
}

// ── Self-service plan upgrade commands ─────────────────────────────────

/**
 * DEF-07: create a REAL gateway order for the upgrade (no locally fabricated id), then hand the PENDING upgrade
 * to the consumer. The plan is NOT changed here; only a verified payment confirmation activates it.
 */
export async function subscriptionUpgradeInitiate(
  ctx: RequestContext,
  body: { targetPlanId: string; paymentMethod: string },
): Promise<Accepted & { razorpayOrderId: string; razorpayKeyId: string; amountMinor: string; currency: string }> {
  // Fail closed: only the gateway path can ever be confirmed, so nothing else may create an upgrade.
  if (body.paymentMethod !== "razorpay") throw new HttpError(422, "PAYMENT_METHOD_UNSUPPORTED", "only online (razorpay) payment can activate a plan upgrade");
  const sub = await repo.findByTenantIdScoped(ctx.tenantId);
  if (!sub) throw new HttpError(404, "NOT_FOUND", "no active subscription");
  const [current, target] = await Promise.all([plansRepo.findByIdScoped(ctx.tenantId, sub.planId), plansRepo.findByIdScoped(ctx.tenantId, body.targetPlanId)]);
  if (!target || target.tenantId !== ctx.tenantId) throw new HttpError(404, "PLAN_NOT_FOUND", "the target plan does not exist");
  if (target.id === sub.planId) throw new HttpError(409, "SAME_PLAN", "you are already on this plan");
  if (current && !(target.priceMinor > current.priceMinor)) throw new HttpError(409, "NOT_AN_UPGRADE", "the target plan is not dearer than the current plan; use the downgrade request instead");
  if (sub.status === "cancelled") throw new HttpError(409, "SUBSCRIPTION_CANCELLED", "a cancelled subscription cannot be upgraded");
  // TODO(DEF-07 fast-follow, tracked): abandoned pending_payment rows never expire and hold the one-pending unique
  // slot, so this 409 can persist forever. A later ticket adds expiry/release or returns the existing order id here.
  if (await repo.findPendingUpgrade(ctx.tenantId)) throw new HttpError(409, "UPGRADE_ALREADY_PENDING", "an upgrade is already awaiting payment");

  // Charge the list-price difference (full target price when the current plan is unknown).
  const amount = current ? target.priceMinor - current.priceMinor : target.priceMinor;
  const id = randomUUID();
  const order = await razorpay.createOrder(amount, "INR", `upg-${id}`, {
    tenantId: ctx.tenantId, upgradeId: id, subscriptionId: sub.id, targetPlanId: target.id, purpose: "plan_upgrade",
  });
  await queue.publish(COMMANDS.subscriptionUpgradeInitiate, {
    messageId: id,
    type: COMMANDS.subscriptionUpgradeInitiate,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: {
      id, tenantId: ctx.tenantId, subscriptionId: sub.id, fromPlanId: sub.planId, targetPlanId: target.id,
      paymentMethod: body.paymentMethod, razorpayOrderId: order.id, amountMinor: amount.toString(), currency: "INR",
    },
  });
  return {
    id, status: "accepted", correlationId: ctx.correlationId,
    razorpayOrderId: order.id, razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? "", amountMinor: amount.toString(), currency: "INR",
  };
}

/** Owner decision #24: record a downgrade REQUEST (usage was checked by the route; the consumer re-checks nothing it cannot own). */
export async function subscriptionDowngradeRequest(
  ctx: RequestContext,
  body: { subscriptionId: string; fromPlanId: string; targetPlanId: string; reason: string; usage: { checks: Array<{ resource: string; used: number; limit: number }> } },
): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.subscriptionDowngradeRequest, {
    messageId: randomUUID(),
    type: COMMANDS.subscriptionDowngradeRequest,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "pending", correlationId: ctx.correlationId };
}

/**
 * Owner decision #24: platform billing decides. The envelope carries the
 * REQUESTING tenant (the consumer's RLS scope); the actor is the approver.
 */
export async function subscriptionDowngradeDecision(
  ctx: RequestContext,
  body: { requestId: string; tenantId: string; decision: "approve" | "reject"; reason?: string | undefined },
): Promise<Accepted> {
  await queue.publish(COMMANDS.subscriptionDowngradeDecision, {
    messageId: randomUUID(),
    type: COMMANDS.subscriptionDowngradeDecision,
    tenantId: body.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { id: body.requestId, decision: body.decision, reason: body.reason ?? null },
  });
  return { id: body.requestId, status: "accepted", correlationId: ctx.correlationId };
}

export async function subscriptionDowngrade(ctx: RequestContext, body: { targetPlanId: string }): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.subscriptionDowngrade, {
    messageId: id,
    type: COMMANDS.subscriptionDowngrade,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, targetPlanId: body.targetPlanId },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function subscriptionCancelSelf(ctx: RequestContext, body: { reason: string; feedback?: string | undefined }): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.subscriptionCancelSelf, {
    messageId: id,
    type: COMMANDS.subscriptionCancelSelf,
    tenantId: ctx.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, reason: body.reason, feedback: body.feedback ?? null },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}
