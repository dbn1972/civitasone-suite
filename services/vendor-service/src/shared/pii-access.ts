import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { db } from "./db.js";
import { enqueueMany } from "./outbox.js";
import { AUDIT_TOPIC } from "./audit.js";

/**
 * DPDP: record that `ctx.actorId` read PII on the given resources. One
 * `pii.access.logged` event per resource on the `audit.event.record` topic
 * (same shape as visitor-service's logPiiAccess/logPiiAccessBatch:
 * accessId, resourceType, resourceId, purpose, accessedAt). Written through the
 * transactional outbox. Throws on failure: a PII read that cannot be audited is
 * refused rather than served silently.
 */
export async function logPiiAccess(
  ctx: RequestContext,
  resourceType: string,
  resourceIds: readonly string[],
  purpose: string,
): Promise<void> {
  if (resourceIds.length === 0) return;
  const accessedAt = new Date().toISOString();
  await db.transaction(async (tx) => {
    await enqueueMany(
      tx,
      resourceIds.map((resourceId) => ({
        topic: AUDIT_TOPIC,
        eventType: "pii.access.logged",
        tenantId: ctx.tenantId,
        actorId: ctx.actorId,
        correlationId: ctx.correlationId,
        payload: { accessId: randomUUID(), resourceType, resourceId, purpose, accessedAt },
      })),
    );
  });
}
