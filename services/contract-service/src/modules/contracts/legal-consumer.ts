import type { Queue } from "@civitasone/queue";
import { NonRetryableError } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import { contractLegalClearances } from "./schema.js";

const AUDIT_TOPIC = "audit.event.record";

/**
 * DEF-32: legal-service -> contract. Records legal.contract_review.cleared durably so the activation gate
 * (legal-gate.ts, applied in contracts/commands.ts and the contract.contract.activate consumer) can read it.
 * Idempotent: a re-delivery or a second event for the same review changes nothing.
 */
export function registerLegalClearanceConsumers(queue: Queue): void {
  queue.subscribe(CONSUMED_EVENTS.legalContractCleared, async (msg) => {
    const p = msg.payload as { reviewId?: string; contractRef?: string; valueMinor?: number | string };
    if (!p?.reviewId || !p.contractRef) throw new NonRetryableError("LEGAL_CLEARANCE_MALFORMED: reviewId and contractRef are required");
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.insert(contractLegalClearances).values({
        tenantId: msg.tenantId, reviewId: p.reviewId!, contractRef: p.contractRef!, valueMinor: String(p.valueMinor ?? 0),
      }).onConflictDoNothing();
      await enqueue(tx, {
        topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { service: "contract", action: "legal_clearance_received", resourceType: "legal_clearance", resourceId: p.reviewId, outcome: "success" },
      });
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });
}
