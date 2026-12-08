/**
 * visitor-service: DPDP compliance helpers — consent capture + PII access logging.
 *
 * Requirements 18.1, 18.5, 18.6:
 * - logConsent: inserts into visitor.consent_log before any PII write
 * - logPiiAccess: inserts into visitor.pii_access_log + outbox audit.event.record
 *   on every PII read in repo.ts files across modules
 *
 * Both functions accept a DrizzleTx so they can participate in the caller's
 * transaction (consent log before the write, PII access log after the read).
 * For PII access logging in read-only repo functions that run outside a
 * transaction, a top-level `db` import is used as the tx parameter.
 */
import { randomUUID } from "node:crypto";
import type { DrizzleTx } from "../../shared/outbox.js";
import { enqueue, enqueueMany } from "../../shared/outbox.js";
import { consentLog, piiAccessLog } from "./schema.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * DEF-13: consent_log is append-only and NOT PII-protected, so visitor_ref must be an opaque
 * reference (a visit-request / tracking UUID). Anything else (a phone, an email, a name) is refused
 * so PII can never be written there again.
 */
export function isOpaqueVisitorRef(ref: string): boolean {
  return UUID_RE.test(ref);
}

/**
 * Requirement 18.1 / 18.5: Record explicit consent before storing visitor PII.
 *
 * @param tx        - Drizzle transaction or db instance
 * @param tenantId  - Tenant UUID
 * @param visitorRef - Non-PII reference to the data subject (tracking ref or internal ID)
 * @param purpose   - Stated purpose (e.g. "visit_management", "security", "emergency_contact")
 * @param dataCollected - Array of field names being collected (e.g. ["name","phone","email"])
 * @param retentionDays - How long data will be retained (default 365)
 */
export async function logConsent(
  tx: DrizzleTx,
  tenantId: string,
  visitorRef: string,
  purpose: string,
  dataCollected: string[] = [],
  retentionDays = 365,
): Promise<void> {
  if (!isOpaqueVisitorRef(visitorRef)) {
    throw new Error("logConsent: visitorRef must be an opaque UUID reference, never PII (DEF-13)");
  }
  await tx.insert(consentLog).values({
    id: randomUUID(),
    tenantId,
    visitorRef,
    purpose,
    dataCollected,
    retentionDays,
    consentedAt: new Date(),
    createdAt: new Date(),
  });
}

/**
 * Requirement 18.6: Log every PII read + publish audit.event.record via outbox.
 *
 * @param tx           - Drizzle transaction or db instance
 * @param tenantId     - Tenant UUID
 * @param actorId      - UUID of the user/service account accessing PII
 * @param resourceType - Type of entity whose PII was accessed (e.g. "visit_request", "blacklist")
 * @param resourceId   - UUID of the accessed entity
 * @param purpose      - Stated purpose for the access (e.g. "list_view", "detail_view", "export")
 * @param correlationId - Request correlation ID for tracing
 */
export async function logPiiAccess(
  tx: DrizzleTx,
  tenantId: string,
  actorId: string,
  resourceType: string,
  resourceId: string,
  purpose: string,
  correlationId?: string,
): Promise<void> {
  const accessId = randomUUID();
  const now = new Date();

  await tx.insert(piiAccessLog).values({
    id: accessId,
    tenantId,
    accessorId: actorId,
    resourceType,
    resourceId,
    purpose,
    accessedAt: now,
  });

  // Publish audit event via outbox so audit-service has a record
  await enqueue(tx, {
    topic: "audit.event.record",
    eventType: "pii.access.logged",
    tenantId,
    actorId,
    correlationId: correlationId ?? randomUUID(),
    payload: {
      accessId,
      resourceType,
      resourceId,
      purpose,
      accessedAt: now.toISOString(),
    },
  });
}

/** Rows per multi-row pii_access_log INSERT (7 columns; far below PG's parameter cap). */
const PII_BATCH_CHUNK = 1000;

/**
 * Batched {@link logPiiAccess} for list reads (CLOS3-S6-15/16): identical audit
 * semantics - one pii_access_log row and one `pii.access.logged` outbox event PER
 * resource id, each with its own accessId - but written with multi-row INSERTs, so a
 * list of N rows costs a constant number of statements instead of 2N round trips.
 */
export async function logPiiAccessBatch(
  tx: DrizzleTx,
  tenantId: string,
  actorId: string,
  resourceType: string,
  resourceIds: readonly string[],
  purpose: string,
  correlationId?: string,
): Promise<void> {
  if (resourceIds.length === 0) return;
  const now = new Date();
  const entries = resourceIds.map((resourceId) => ({ accessId: randomUUID(), resourceId }));

  for (let i = 0; i < entries.length; i += PII_BATCH_CHUNK) {
    await tx.insert(piiAccessLog).values(
      entries.slice(i, i + PII_BATCH_CHUNK).map(({ accessId, resourceId }) => ({
        id: accessId,
        tenantId,
        accessorId: actorId,
        resourceType,
        resourceId,
        purpose,
        accessedAt: now,
      })),
    );
  }

  await enqueueMany(
    tx,
    entries.map(({ accessId, resourceId }) => ({
      topic: "audit.event.record",
      eventType: "pii.access.logged",
      tenantId,
      actorId,
      correlationId: correlationId ?? randomUUID(),
      payload: { accessId, resourceType, resourceId, purpose, accessedAt: now.toISOString() },
    })),
  );
}
