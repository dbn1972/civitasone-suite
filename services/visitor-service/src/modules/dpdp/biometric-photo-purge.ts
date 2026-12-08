/**
 * visitor-service: biometric photo purge (DEF-22, DPDP / Requirement 8.5).
 *
 * The visitor's face photo (visit_requests.photo_ref) is biometric data and must be deleted 24h
 * after check-out — previously only documented, never implemented, so photos lived until the
 * ~365-day general purge. This sweep runs hourly alongside the DEF-01 retention/erasure purge
 * (purge-worker.ts) and reuses its pattern: cross-tenant eligibility scan on the BYPASSRLS
 * scannerDb, every write on the primary db inside runWithTenant(tenantId, ...), and blob deletion
 * via document-scan/image-cleanup.ts deleteFromStorage().
 *
 * A visit is eligible when it has a photo_ref and its LATEST check-in/out event is an 'out' older
 * than the cutoff (a later re-entry, e.g. multi-day pass, defers deletion until the final exit).
 * The blob is deleted FIRST; the DB pointer is nulled (and photo_purged_at stamped) only for blobs
 * whose deletion succeeded, so a storage failure is retried next sweep rather than orphaning it.
 */
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { visitRequests } from "../visit-request/schema.js";
import { deleteFromStorage } from "../document-scan/image-cleanup.js";
import type { Db } from "../../shared/db.js";

const SYSTEM_ACTOR = "00000000-0000-0000-0000-000000000000";
const HOUR_MS = 60 * 60_000;

export interface BiometricPurgeOptions {
  intervalMs?: number;
  /** Delay after check-out before the photo is deleted. Default 24h. */
  delayMs?: number;
  batchSize?: number;
  /** Test hook: evaluate against this instant instead of now. */
  now?: Date;
  logger?: { info: (...a: any[]) => void; warn: (...a: any[]) => void };
}

export function startBiometricPhotoPurge(db: Db, scannerDb: Db, opts: BiometricPurgeOptions = {}): NodeJS.Timeout {
  const { intervalMs = HOUR_MS, logger } = opts;
  const timer = setInterval(() => {
    void processBiometricPhotoPurge(db, scannerDb, opts).catch((err) =>
      logger?.warn({ err, event: "biometric_photo_purge_failed" }, "biometric photo purge cycle failed"),
    );
  }, intervalMs);
  timer.unref();
  return timer;
}

export async function processBiometricPhotoPurge(
  db: Db,
  scannerDb: Db,
  opts: BiometricPurgeOptions = {},
): Promise<{ purgedCount: number }> {
  const { delayMs = 24 * HOUR_MS, batchSize = 500, logger } = opts;
  const cutoff = new Date((opts.now ?? new Date()).getTime() - delayMs).toISOString();

  // deleteFromStorage is a silent no-op without S3_BUCKET; never record a purge that deleted nothing.
  if (!process.env.S3_BUCKET) {
    logger?.warn({ event: "biometric_photo_purge_skipped_no_storage" }, "S3_BUCKET not configured; biometric photo purge skipped, photo_ref retained");
    return { purgedCount: 0 };
  }

  const eligible = await scannerDb
    .select({ id: visitRequests.id, tenantId: visitRequests.tenantId, photoRef: visitRequests.photoRef })
    .from(visitRequests)
    .where(
      and(
        isNotNull(visitRequests.photoRef),
        sql`(
          SELECT MAX(ci."timestamp") FROM visitor.check_ins ci
          INNER JOIN visitor.digital_passes dp ON dp.id = ci.pass_id
          WHERE dp.visit_request_id = ${visitRequests.id} AND ci.direction = 'out'
        ) < ${cutoff}`,
        // no re-entry after the last exit
        sql`NOT EXISTS (
          SELECT 1 FROM visitor.check_ins ci2
          INNER JOIN visitor.digital_passes dp2 ON dp2.id = ci2.pass_id
          WHERE dp2.visit_request_id = ${visitRequests.id} AND ci2.direction = 'in'
            AND ci2."timestamp" > (
              SELECT MAX(ci3."timestamp") FROM visitor.check_ins ci3
              INNER JOIN visitor.digital_passes dp3 ON dp3.id = ci3.pass_id
              WHERE dp3.visit_request_id = ${visitRequests.id} AND ci3.direction = 'out'
            )
        )`,
      ),
    )
    .limit(batchSize);

  let purgedCount = 0;
  const byTenant = new Map<string, { id: string; photoRef: string }[]>();
  for (const r of eligible) {
    if (!r.photoRef) continue;
    const list = byTenant.get(r.tenantId) ?? [];
    list.push({ id: r.id, photoRef: r.photoRef });
    byTenant.set(r.tenantId, list);
  }

  for (const [tenantId, rows] of byTenant) {
    const deleted: string[] = [];
    for (const r of rows) {
      try {
        await deleteFromStorage(r.photoRef);
        deleted.push(r.id);
      } catch (err) {
        logger?.warn({ err, tenantId, visitRequestId: r.id, event: "biometric_photo_delete_failed" },
          "biometric photo blob deletion failed; will retry next sweep");
      }
    }
    if (deleted.length === 0) continue;
    await runWithTenant(tenantId, () =>
      db.transaction((tx) =>
        tx
          .update(visitRequests)
          .set({ photoRef: null, photoPurgedAt: new Date(), updatedAt: new Date(), updatedBy: SYSTEM_ACTOR })
          .where(and(eq(visitRequests.tenantId, tenantId), inArray(visitRequests.id, deleted))),
      ),
    );
    purgedCount += deleted.length;
  }

  logger?.info({ purgedCount, event: "biometric_photo_purge_complete" }, `biometric photo purge: ${purgedCount} photo(s) deleted`);
  return { purgedCount };
}
