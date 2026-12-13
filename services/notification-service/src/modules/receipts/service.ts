/**
 * DEF-77 (G-08): ingest a provider delivery receipt — record it and fold it into deliveries.status.
 */
import { and, eq } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { enqueue } from "../../shared/outbox.js";
import { notificationDeliveries, deliveryReceipts } from "../deliveries/schema.js";
import { normalizeProviderStatus, nextDeliveryStatus } from "./domain.js";

const AUDIT_TOPIC = "audit.event.record";

export type ReceiptInput = {
  provider: string;
  providerStatus: string;
  deliveryId?: string | undefined;
  providerMessageId?: string | undefined;
  occurredAt?: Date | undefined;
  errorCode?: string | undefined;
};

export type ReceiptOutcome =
  | { result: "applied"; deliveryId: string; status: string }
  | { result: "recorded"; deliveryId: string; status: string } // stored, delivery status unchanged (no-downgrade)
  | { result: "duplicate"; deliveryId: string }
  | { result: "unknown_delivery" }
  | { result: "unknown_status" };

export async function recordDeliveryReceipt(
  ctx: { tenantId: string; actorId: string; correlationId?: string },
  input: ReceiptInput,
): Promise<ReceiptOutcome> {
  const normalized = normalizeProviderStatus(input.providerStatus);
  if (!normalized) return { result: "unknown_status" };
  const occurredAt = input.occurredAt ?? new Date();

  return db.transaction(async (tx) => {
    const where = input.deliveryId
      ? and(eq(notificationDeliveries.tenantId, ctx.tenantId), eq(notificationDeliveries.id, input.deliveryId))
      : input.providerMessageId
        ? and(eq(notificationDeliveries.tenantId, ctx.tenantId), eq(notificationDeliveries.providerMessageId, input.providerMessageId))
        : undefined;
    if (!where) return { result: "unknown_delivery" } as const;

    const rows = await tx.select().from(notificationDeliveries).where(where).limit(1);
    const delivery = rows[0];
    if (!delivery) return { result: "unknown_delivery" } as const;

    // The UNIQUE key includes occurred_at, so a replay with no caller-supplied `occurredAt` (defaulted to now())
    // would never collide. Without a provider timestamp, dedupe on delivery + provider status (+ provider
    // message id when supplied) instead of relying on occurred_at.
    if (!input.occurredAt) {
      const providerStatus = input.providerStatus.trim().toLowerCase().slice(0, 64);
      const prior = await tx.select({ id: deliveryReceipts.id }).from(deliveryReceipts).where(and(
        eq(deliveryReceipts.tenantId, ctx.tenantId),
        eq(deliveryReceipts.deliveryId, delivery.id),
        eq(deliveryReceipts.providerStatus, providerStatus),
        input.providerMessageId ? eq(deliveryReceipts.providerMessageId, input.providerMessageId) : undefined,
      )).limit(1);
      if (prior.length > 0) return { result: "duplicate", deliveryId: delivery.id } as const;
    }

    const inserted = await tx.insert(deliveryReceipts).values({
      tenantId: ctx.tenantId,
      deliveryId: delivery.id,
      provider: input.provider,
      providerMessageId: input.providerMessageId ?? null,
      status: normalized,
      providerStatus: input.providerStatus.trim().toLowerCase().slice(0, 64),
      errorCode: input.errorCode ?? null,
      occurredAt,
    }).onConflictDoNothing().returning({ id: deliveryReceipts.id });
    if (inserted.length === 0) return { result: "duplicate", deliveryId: delivery.id } as const;

    const next = nextDeliveryStatus(delivery.status, normalized);
    const patch: Partial<typeof notificationDeliveries.$inferInsert> = {};
    if (next) {
      patch.status = next;
      patch.updatedBy = ctx.actorId;
      patch.updatedAt = new Date();
      patch.version = delivery.version + 1;
      if (next === "delivered" && !delivery.sentAt) patch.sentAt = occurredAt;
      if (next === "failed") {
        patch.error = (input.errorCode ?? input.providerStatus).slice(0, 500);
        patch.errorDetail = `provider receipt: ${input.provider} ${input.providerStatus}`;
      }
    }
    // Remember the provider id the first time a receipt supplies it, so later id-only callbacks resolve.
    if (input.providerMessageId && !delivery.providerMessageId) {
      patch.providerMessageId = input.providerMessageId;
    }
    if (Object.keys(patch).length > 0) {
      await tx.update(notificationDeliveries).set(patch)
        .where(and(eq(notificationDeliveries.id, delivery.id), eq(notificationDeliveries.tenantId, ctx.tenantId)));
    }

    await enqueue(tx as Parameters<typeof enqueue>[0], {
      topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: ctx.tenantId,
      actorId: ctx.actorId, correlationId: ctx.correlationId ?? delivery.id,
      payload: {
        service: "notification", action: "delivery_receipt", resourceType: "delivery", resourceId: delivery.id,
        outcome: next ? "applied" : "recorded", provider: input.provider, receiptStatus: normalized,
        deliveryStatus: next ?? delivery.status,
      },
    });
    return next
      ? ({ result: "applied", deliveryId: delivery.id, status: next } as const)
      : ({ result: "recorded", deliveryId: delivery.id, status: delivery.status } as const);
  });
}
