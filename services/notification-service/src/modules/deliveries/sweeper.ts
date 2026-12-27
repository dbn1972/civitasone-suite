import { randomUUID } from "node:crypto";
import { pino } from "pino";
import type { Queue } from "@civitasone/queue";
import { COMMANDS } from "../../topics.js";
import { maskRecipient } from "../../adapters/mask.js";
import { SYSTEM_TEMPLATE_IDS } from "@civitasone/events";
import { runWithTenant } from "@civitasone/db";
import { db } from "../../shared/db.js";
import * as repo from "./repo.js";

/**
 * Templates that must NOT be retried. The retry command below does not carry the original `variables`, so a retried
 * sign-in code would render a literal "{{code}}" -- and a stale one-time code is useless anyway (the candidate can
 * simply request a new one). These deliveries are failed terminally instead of republished.
 */
export const NON_RETRYABLE_TEMPLATE_IDS: ReadonlySet<string> = new Set([SYSTEM_TEMPLATE_IDS.candidateLoginOtp]);

const log = pino({ name: "notification:retry-sweeper" });

/**
 * P1-2: DURABLE retry sweeper. Scans Postgres for deliveries whose retry is due
 * (`status='queued' AND next_retry_at <= now()`), atomically claims each row, and
 * republishes a `notification.send` command so the delivery consumer reprocesses
 * it. Because the due set lives in the DB (not an in-process setTimeout), retries
 * survive a worker restart: a row scheduled before a crash is picked up by the
 * next sweep after the worker comes back.
 *
 * Returns the number of retries republished this cycle (useful for tests).
 */
export async function sweepDueRetries(queue: Queue, now = new Date(), opts: { tenantId?: string } = {}): Promise<number> {
  // `opts.tenantId` restricts the scan to one tenant (test isolation: the unscoped scan also claims every sibling
  // test's due rows). The production interval sweeper passes no scope and remains cross-tenant.
  const due = await repo.findDueRetries(now, 100, opts.tenantId);
  let republished = 0;
  for (const row of due) {
    const claimed = await repo.claimDueRetry(row.id, row.tenantId, row.version, now);
    if (!claimed) continue; // another sweeper instance won the race
    if (NON_RETRYABLE_TEMPLATE_IDS.has(row.templateId)) {
      try {
        await runWithTenant(row.tenantId, () => db.transaction((tx) =>
          repo.updateDeliveryStatus(tx, row.id, "failed", row.updatedBy, row.version + 2, undefined, "retry_not_supported")));
        log.info({ deliveryId: row.id }, "non-retryable template; delivery failed instead of republished");
      } catch (err) {
        log.warn({ err, deliveryId: row.id }, "failed to fail non-retryable delivery");
      }
      continue;
    }
    try {
      await queue.publish(COMMANDS.sendNotification, {
        messageId: randomUUID(),
        type: COMMANDS.sendNotification,
        tenantId: row.tenantId,
        actorId: row.updatedBy,
        correlationId: row.id,
        schemaVersion: "1.0",
        payload: {
          templateId: row.templateId,
          recipient: row.recipient,
          recipientId: row.recipientId ?? undefined,
          channel: row.channel,
          deliveryId: row.id,
          retryCount: row.retryCount,
          // V4-G-07: original content (absent only for rows queued before the
          // retry_payload column existed).
          ...(row.retryPayload ?? {}),
        },
      });
      republished++;
      log.info({ deliveryId: row.id, retryCount: row.retryCount, recipient: maskRecipient(row.recipient) }, "republished due retry");
    } catch (err) {
      log.warn({ err, deliveryId: row.id }, "failed to republish due retry; will retry next sweep");
    }
  }
  if (republished > 0) log.info({ republished }, "retry sweep cycle complete");
  return republished;
}

/** Run sweepDueRetries on an interval. Never rethrows — a failing cycle is logged. */
export function startRetrySweeper(queue: Queue, intervalMs = 30_000): NodeJS.Timeout {
  return setInterval(() => {
    sweepDueRetries(queue).catch((err) => log.warn({ err }, "retry sweep cycle failed"));
  }, intervalMs);
}
