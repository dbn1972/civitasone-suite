/**
 * DEF-24 -- refund-service payouts -> GL.
 *
 * refund-service pays a citizen back money that another municipal service already collected (and finance booked as
 * Dr Bank / Cr revenue). Until now `refund.disbursement.completed` had no consumer, so the cash left the treasury with no
 * entry. This posts the payout when it completes and the opposite entry when it is reversed:
 *
 *   refund.disbursement.completed -> Dr contra-revenue (4090) / Cr Bank (1100)   journal type revenue_refund
 *   refund.disbursement.reversed  -> Dr Bank (1100) / Cr contra-revenue (4090)   journal type journal
 *
 * Idempotent three ways: markProcessed on the message id, and a deterministic journal id keyed off the disbursement id
 * (a replay under a new message id hits the journal primary key). A malformed payload (no disbursement id / amount) is
 * dropped with an alert rather than retried forever; an unknown head is refused by the GL consumer (finance.gl.rejected).
 * Cash-basis tenants post too: the original receipt was posted on receipt, so its refund must be.
 */
import { NonRetryableError, type Queue } from "@civitasone/queue";
import { captureError } from "@civitasone/observability";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import { enqueueSpineJournal } from "../gl/spine.js";
import { parsePayout, payoutLines, type PayoutPayload } from "./posting.js";
import { todayIST } from "../../shared/ist-date.js";

const AUDIT_TOPIC = "audit.event.record";

export function registerRefundPayoutConsumers(queue: Queue): void {
  const handle = (topic: string, reversal: boolean): void => {
    queue.subscribe(topic, async (msg) => {
      const p = msg.payload as PayoutPayload;
      const parsed = parsePayout(p);
      if (!parsed) {
        captureError(new Error("refund payout event is not postable"), {
          service: "finance-service", alert: "GL_REFUND_PAYOUT_MALFORMED", topic, tenantId: msg.tenantId, messageId: msg.messageId,
        });
        throw new NonRetryableError(`MALFORMED_REFUND_PAYOUT: ${topic} needs disbursementId and a positive amountMinor`);
      }
      const ref = typeof p.requestNumber === "string" && p.requestNumber ? p.requestNumber : parsed.disbursementId.slice(0, 8);
      const narration = reversal ? `Refund payout reversed ${ref}` : `Refund payout ${ref}`;
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        await enqueueSpineJournal(tx, {
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          sourceKey: `${reversal ? "refund_payout_reversal" : "refund_payout"}:${parsed.disbursementId}`,
          type: reversal ? "journal" : "revenue_refund", // both satisfy finance_journals_type_check
          postingDate: todayIST(),
          lines: payoutLines(parsed.amount, narration, reversal),
        });
        await enqueue(tx, {
          topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            service: "finance", action: reversal ? "refund_payout_reversal_gl_enqueue" : "refund_payout_gl_enqueue",
            resourceType: "refund_disbursement", resourceId: parsed.disbursementId, outcome: "success",
            amountMinor: parsed.amount.toString(),
            ...(typeof p.originalTransactionRef === "string" ? { originalTransactionRef: p.originalTransactionRef } : {}),
          },
        });
      });
      await cache.invalidateResource(msg.tenantId, "journals");
    });
  };
  handle(CONSUMED_EVENTS.refundDisbursementCompleted, false);
  handle(CONSUMED_EVENTS.refundDisbursementReversed, true);
}
