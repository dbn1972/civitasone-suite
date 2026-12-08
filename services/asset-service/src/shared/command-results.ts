/**
 * DEF-30: command-result recording for asset-service consumers.
 *
 * A consumer no longer swallows a failure. It throws (CommandRefusal for a
 * deterministic business refusal -> dead-lettered at once; any other error ->
 * retried then dead-lettered) and the queue's onOutcome hook lands here, which
 * records the terminal status so the caller can poll
 * GET /v1/assets/commands/:commandId with the id from the 202.
 */
import { runWithTenant } from "@civitasone/db";
import { recordCommandResult, outcomeToResultInput } from "@civitasone/outbox";
import type { Queue, CommandOutcome, Handler } from "@civitasone/queue";
import { db } from "./db.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type OutboxTx = Parameters<typeof recordCommandResult>[0];

/** onOutcome hook: persist the terminal outcome in its own tenant-scoped transaction. */
export async function recordOutcome(outcome: CommandOutcome): Promise<void> {
  await runWithTenant(outcome.tenantId, () =>
    db.transaction((tx) => recordCommandResult(tx as unknown as OutboxTx, outcomeToResultInput(outcome))),
  );
}

/** Record `succeeded` inside the handler transaction so a poll right after the write sees it atomically. */
export async function recordSuccess(
  tx: Tx, msg: { messageId: string; tenantId: string }, topic: string, resourceType: string, resourceId: string,
): Promise<void> {
  await recordCommandResult(tx as unknown as OutboxTx, {
    messageId: msg.messageId, tenantId: msg.tenantId, topic, status: "succeeded", resourceType, resourceId,
  });
}

/** queue.subscribe with the outcome hook wired. */
export function subscribeRecorded<T>(queue: Queue, topic: string, handler: Handler<T>): void {
  queue.subscribe<T>(topic, handler, { onOutcome: recordOutcome });
}
