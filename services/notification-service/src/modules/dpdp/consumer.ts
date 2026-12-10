/**
 * notification-service: DPDP erasure of the delivery log (VIS-06).
 *
 * visitor-service emits `visitor.dpdp.subject_purged` ({ recipients: string[] } — the purged visitors'
 * phones/emails) after it purges their PII. The delivery log keeps the recipient of every send, so
 * without this consumer a purged visitor's phone/email stayed readable in `deliveries.recipient`.
 *
 * Matching is by the keyed blind index (`recipient_hash`), never by the sealed column. Rows are
 * ANONYMISED, not deleted — the delivery record (status, channel, template, timestamps) is retained
 * for operational statistics: `recipient` becomes the sentinel, `recipient_hash` is cleared and
 * `retry_payload` (merge variables that may carry the visitor's name) is dropped. Rows still `queued`
 * for retry are marked `skipped` so the retry sweeper does not try to deliver to a sentinel.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { NonRetryableError } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { markProcessed } from "../../shared/outbox.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { notificationDeliveries } from "../deliveries/schema.js";
import { recipientHashOf } from "../deliveries/recipient-hash.js";

/** Value written to `deliveries.recipient` for an erased subject. */
export const RECIPIENT_PURGED = "[PURGED]";

export interface SubjectPurgedPayload {
  recipients: string[];
}

export function registerDpdpErasureConsumers(queue: Queue): void {
  const q = tenantScoped(queue);

  q.subscribe<SubjectPurgedPayload>(CONSUMED_EVENTS.visitorDpdpSubjectPurged, async (msg) => {
    const recipients = msg.payload?.recipients;
    if (!Array.isArray(recipients)) {
      // Already-scrubbed replay / malformed message: nothing to act on, never retry.
      throw new NonRetryableError("INVALID_SUBJECT_PURGED_PAYLOAD: recipients[] is required");
    }
    const hashes = [...new Set(recipients.map((r) => recipientHashOf(typeof r === "string" ? r : null)).filter((h): h is string => !!h))];
    if (hashes.length === 0) return;

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return; // idempotent replay
      await tx
        .update(notificationDeliveries)
        .set({
          recipient: RECIPIENT_PURGED,
          recipientHash: null,
          retryPayload: null,
          // A delivery still waiting to be (re)sent must not be attempted to a purged address.
          status: sql`CASE WHEN ${notificationDeliveries.status} = 'queued' THEN 'skipped' ELSE ${notificationDeliveries.status} END`,
          nextRetryAt: sql`CASE WHEN ${notificationDeliveries.status} = 'queued' THEN NULL ELSE ${notificationDeliveries.nextRetryAt} END`,
          updatedAt: new Date(),
          updatedBy: msg.actorId,
        })
        .where(and(eq(notificationDeliveries.tenantId, msg.tenantId), inArray(notificationDeliveries.recipientHash, hashes)));
    });
  });
}
