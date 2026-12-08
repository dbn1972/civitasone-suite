import type { Queue } from "@civitasone/queue";
import { and, eq } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import { legalClearances } from "../po/schema.js";

const AUDIT_TOPIC = "audit.event.record";

export type LegalClearance = {
  reviewId: string;
  contractRef: string;
  valueMinor: number | string; // legal-service now emits an exact base-10 string
  clearedAt: string;
};

/**
 * legal-service -> procurement: record contract clearance for the high-value PO gate (DEF-32).
 * The clearance is stored durably (po.legal_clearances, migration 0052) AND cached; the gate reads the table, so a
 * clearance never lapses with the cache TTL.
 */
export function registerClearanceConsumers(queue: Queue): void {
  queue.subscribe(CONSUMED_EVENTS.legalContractCleared, async (msg) => {
    const p = msg.payload as {
      reviewId: string; contractRef: string; valueMinor: number | string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const record: LegalClearance = {
        reviewId: p.reviewId,
        contractRef: p.contractRef,
        valueMinor: p.valueMinor,
        clearedAt: new Date().toISOString(),
      };
      await tx.insert(legalClearances).values({
        tenantId: msg.tenantId, reviewId: p.reviewId, contractRef: p.contractRef,
        valueMinor: String(p.valueMinor), clearedAt: new Date(record.clearedAt),
      }).onConflictDoNothing();
      await cache.put(
        cache.makeKey(msg.tenantId, "legal_clearance", p.reviewId),
        record,
        86400,
      );
      await enqueue(tx as Parameters<typeof enqueue>[0], {
        topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { service: "procurement", action: "legal_clearance_received", resourceType: "legal_clearance", resourceId: p.reviewId, outcome: "success" },
      });
    });
  });
}

/** The value (paise) legal-service cleared this review for, or null if it was never cleared (durable table, read inside the caller's transaction). */
export async function clearedValueTx(tx: Pick<typeof db, "select">, tenantId: string, reviewId: string): Promise<bigint | null> {
  const rows = await tx.select({ valueMinor: legalClearances.valueMinor }).from(legalClearances)
    .where(and(eq(legalClearances.tenantId, tenantId), eq(legalClearances.reviewId, reviewId))).limit(1);
  const v = rows[0]?.valueMinor;
  if (v === undefined) return null;
  return /^\d+$/.test(v) ? BigInt(v) : 0n; // an unparseable recorded value covers nothing
}

/** Clearance for a legal review (cache first, then the durable table), or null if that review was never cleared. */
export async function getLegalClearance(tenantId: string, reviewId: string): Promise<LegalClearance | null> {
  return cache.getOrLoad(
    cache.makeKey(tenantId, "legal_clearance", reviewId),
    async () => {
      const rows = await db.transaction((tx) => tx.select().from(legalClearances)
        .where(and(eq(legalClearances.tenantId, tenantId), eq(legalClearances.reviewId, reviewId))).limit(1));
      const r = rows[0];
      return r ? { reviewId: r.reviewId, contractRef: r.contractRef, valueMinor: r.valueMinor, clearedAt: r.clearedAt.toISOString() } : null;
    },
  );
}
