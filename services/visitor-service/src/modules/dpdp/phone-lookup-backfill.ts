/**
 * visitor-service: backfill visit_requests.visitor_phone_lookup (DEF-01).
 *
 * Rows written before migration 0020 have a NULL lookup. The blind index is keyed, so it can only
 * be computed in the app: decrypt the stored phone and write the index. Idempotent (only touches
 * NULL-lookup rows), tenant-scoped, batched. Rows whose phone cannot be decrypted or is the purge
 * sentinel are skipped rather than failing the caller.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { visitRequests } from "../visit-request/schema.js";
import { phoneLookup } from "../visit-request/phone-lookup.js";
import { PiiDecryptError, decryptPii } from "../../shared/pii-crypto.js";

// Structural type so both db.transaction handles and test handles fit.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = any;

export async function backfillPhoneLookup(tx: Tx, tenantId: string, batchSize = 500): Promise<number> {
  let total = 0;
  // Rows that stay NULL (undecryptable / purged) are excluded from later batches via `seen`.
  const seen = new Set<string>();
  for (;;) {
    const rows: { id: string; raw: string }[] = await tx
      .select({ id: visitRequests.id, raw: sql<string>`${visitRequests.visitorPhone}`.mapWith(String) })
      .from(visitRequests)
      .where(and(eq(visitRequests.tenantId, tenantId), isNull(visitRequests.visitorPhoneLookup)))
      .limit(batchSize + seen.size);
    const fresh = rows.filter((r) => !seen.has(r.id));
    if (fresh.length === 0) break;
    for (const r of fresh) {
      seen.add(r.id);
      let lookup: string | null = null;
      try {
        lookup = phoneLookup(decryptPii(r.raw));
      } catch (e) {
        if (!(e instanceof PiiDecryptError)) throw e;
      }
      if (!lookup) continue;
      await tx.update(visitRequests).set({ visitorPhoneLookup: lookup }).where(eq(visitRequests.id, r.id));
      total++;
    }
  }
  return total;
}
