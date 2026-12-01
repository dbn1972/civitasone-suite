/**
 * visitor-service: lazy backfill of visit_requests.visitor_phone_lookup (DEF-01).
 *
 * Migration 0020 adds the blind-index column, but the HMAC is keyed by
 * VISITOR_PII_KEY and cannot be computed in SQL, so rows written before the
 * migration have a NULL lookup. Before matching an erasure-by-phone request the
 * consumer calls this to index that tenant's un-indexed rows. Idempotent and
 * batched; already-purged rows (sentinel phone) are skipped.
 */
import { and, eq, isNull, ne } from "drizzle-orm";
import type { DrizzleTx } from "../../shared/outbox.js";
import { phoneBlindIndex } from "../../shared/pii-crypto.js";
import { visitRequests } from "../visit-request/schema.js";

const PURGED_SENTINEL = "[PURGED]";
const BATCH = 500;

export async function backfillVisitorPhoneLookup(tx: DrizzleTx, tenantId: string): Promise<number> {
  let total = 0;
  for (;;) {
    const rows = await tx
      .select({ id: visitRequests.id, visitorPhone: visitRequests.visitorPhone })
      .from(visitRequests)
      .where(
        and(
          eq(visitRequests.tenantId, tenantId),
          isNull(visitRequests.visitorPhoneLookup),
          ne(visitRequests.visitorName, PURGED_SENTINEL),
        ),
      )
      .limit(BATCH);
    if (rows.length === 0) return total;
    for (const r of rows) {
      await tx
        .update(visitRequests)
        .set({ visitorPhoneLookup: phoneBlindIndex(r.visitorPhone) })
        .where(and(eq(visitRequests.tenantId, tenantId), eq(visitRequests.id, r.id)));
    }
    total += rows.length;
    if (rows.length < BATCH) return total;
  }
}
