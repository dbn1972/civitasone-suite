import { pino } from "pino";
import type { Queue } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { markProcessed } from "../../shared/outbox.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import * as payments from "./payments.js";

const log = pino({ name: "refund.payments.consumer" });

const POSITIVE_MINOR = /^[1-9]\d{0,17}$/;

/**
 * DEF-15: maintains refund.original_payments from revenue-service's
 * `revenue.receipt.captured` event. This projection is what refund requests are
 * validated against (route + create consumer). Malformed payloads are ignored
 * (fail closed: a refund can only ever be raised against a payment we have a
 * well-formed record of). `queue` must already be tenant-scoped.
 */
export function registerPaymentConsumer(queue: Queue): void {
  queue.subscribe(CONSUMED_EVENTS.receiptCaptured, async (msg) => {
    const p = msg.payload as { receiptId?: unknown; assesseeId?: unknown; amountMinor?: unknown; channel?: unknown };
    const receiptId = typeof p.receiptId === "string" ? p.receiptId.trim() : "";
    const amount = typeof p.amountMinor === "number" ? String(p.amountMinor) : p.amountMinor;
    if (!receiptId || typeof amount !== "string" || !POSITIVE_MINOR.test(amount)) {
      log.warn({ receiptId: p.receiptId }, "receipt.captured ignored: malformed receiptId/amountMinor");
      return;
    }
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await payments.upsertPayment(tx, {
        tenantId: msg.tenantId,
        receiptId,
        amountMinor: BigInt(amount),
        channel: typeof p.channel === "string" ? p.channel.slice(0, 32) : null,
        assesseeId: typeof p.assesseeId === "string" ? p.assesseeId : null,
      });
    });
  });
}
