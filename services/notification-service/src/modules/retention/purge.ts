/**
 * DEF-41 (DPDP storage limitation): retention purge for message content and recipients.
 *
 * Rows older than the retention window are scrubbed IN PLACE — the operational record (status, channel,
 * template, timestamps, counts) is kept for statistics, but everything that identifies a person or carries
 * message content is removed:
 *
 *   deliveries.deliveries        recipient -> "[PURGED]", recipient_hash -> NULL, retry_payload -> NULL, purged_at set
 *   dnd.held_notifications       delivery_payload -> {}            (only rows already released/cancelled)
 *   push.in_app_messages         body -> "[PURGED]"
 *   stream.notifications         body -> "[PURGED]"
 *
 * Rows that are still pending work are never touched: a `queued` delivery (retry/DND hold) and a `held`
 * notification are live — purging them would break delivery, so they wait until they reach a terminal state.
 *
 * Cross-tenant discovery uses the BYPASSRLS scanner pool (read-only); every write runs on the primary pool
 * inside runWithTenant(tenantId) so RLS re-checks each mutation (same split as the other sweepers).
 */
import { sql } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { db } from "../../shared/db.js";
import { scannerDb } from "../../shared/scanner-db.js";

export const RECIPIENT_PURGED = "[PURGED]";
export const BODY_PURGED = "[PURGED]";
export const DEFAULT_RETENTION_DAYS = 90;
const BATCH = 1000;

/** NOTIFICATION_RETENTION_DAYS (default 90). A non-positive / non-numeric value falls back to the default. */
export function getRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.NOTIFICATION_RETENTION_DAYS);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_RETENTION_DAYS;
}

export interface PurgeResult {
  deliveries: number;
  heldNotifications: number;
  inAppMessages: number;
  streamNotifications: number;
}

type Rows = Array<Record<string, unknown>>;

async function tenantsWithExpired(cutoff: Date): Promise<string[]> {
  const iso = cutoff.toISOString();
  const rows = (await scannerDb.execute(sql`
    SELECT tenant_id FROM deliveries.deliveries
      WHERE purged_at IS NULL AND status <> 'queued' AND created_at < ${iso}::timestamptz
    UNION
    SELECT tenant_id FROM dnd.held_notifications
      WHERE status <> 'held' AND delivery_payload <> '{}'::jsonb AND updated_at < ${iso}::timestamptz
    UNION
    SELECT tenant_id FROM push.in_app_messages
      WHERE body <> ${BODY_PURGED} AND created_at < ${iso}::timestamptz
    UNION
    SELECT tenant_id FROM stream.notifications
      WHERE body <> ${BODY_PURGED} AND created_at < ${iso}::timestamptz
  `)) as unknown as Rows;
  return rows.map((r) => String(r.tenant_id));
}

async function purgeTenant(tenantId: string, cutoff: Date, now: Date): Promise<PurgeResult> {
  const iso = cutoff.toISOString();
  const nowIso = now.toISOString();
  const out: PurgeResult = { deliveries: 0, heldNotifications: 0, inAppMessages: 0, streamNotifications: 0 };

  // Bounded batches so one huge backlog never holds a long write transaction.
  for (;;) {
    const n = await runWithTenant(tenantId, () => db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        UPDATE deliveries.deliveries SET
          recipient = ${RECIPIENT_PURGED}, recipient_hash = NULL, retry_payload = NULL,
          purged_at = ${nowIso}::timestamptz, updated_at = ${nowIso}::timestamptz
        WHERE id IN (
          SELECT id FROM deliveries.deliveries
          WHERE tenant_id = ${tenantId}::uuid AND purged_at IS NULL AND status <> 'queued'
            AND created_at < ${iso}::timestamptz
          LIMIT ${BATCH})
        RETURNING id`)) as unknown as Rows;
      return rows.length;
    }));
    out.deliveries += n;
    if (n < BATCH) break;
  }

  for (;;) {
    const n = await runWithTenant(tenantId, () => db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        UPDATE dnd.held_notifications SET delivery_payload = '{}'::jsonb
        WHERE id IN (
          SELECT id FROM dnd.held_notifications
          WHERE tenant_id = ${tenantId}::uuid AND status <> 'held' AND delivery_payload <> '{}'::jsonb
            AND updated_at < ${iso}::timestamptz
          LIMIT ${BATCH})
        RETURNING id`)) as unknown as Rows;
      return rows.length;
    }));
    out.heldNotifications += n;
    if (n < BATCH) break;
  }

  for (;;) {
    const n = await runWithTenant(tenantId, () => db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        UPDATE push.in_app_messages SET body = ${BODY_PURGED}
        WHERE id IN (
          SELECT id FROM push.in_app_messages
          WHERE tenant_id = ${tenantId}::uuid AND body <> ${BODY_PURGED} AND created_at < ${iso}::timestamptz
          LIMIT ${BATCH})
        RETURNING id`)) as unknown as Rows;
      return rows.length;
    }));
    out.inAppMessages += n;
    if (n < BATCH) break;
  }

  for (;;) {
    const n = await runWithTenant(tenantId, () => db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        UPDATE stream.notifications SET body = ${BODY_PURGED}
        WHERE id IN (
          SELECT id FROM stream.notifications
          WHERE tenant_id = ${tenantId}::uuid AND body <> ${BODY_PURGED} AND created_at < ${iso}::timestamptz
          LIMIT ${BATCH})
        RETURNING id`)) as unknown as Rows;
      return rows.length;
    }));
    out.streamNotifications += n;
    if (n < BATCH) break;
  }

  return out;
}

/**
 * Purge everything older than `retentionDays` (default: NOTIFICATION_RETENTION_DAYS). Returns totals across
 * tenants. Idempotent: scrubbed rows no longer match the discovery predicates.
 */
export async function purgeExpired(opts: { now?: Date; retentionDays?: number } = {}): Promise<PurgeResult> {
  const now = opts.now ?? new Date();
  const days = opts.retentionDays ?? getRetentionDays();
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const total: PurgeResult = { deliveries: 0, heldNotifications: 0, inAppMessages: 0, streamNotifications: 0 };
  for (const tenantId of await tenantsWithExpired(cutoff)) {
    const r = await purgeTenant(tenantId, cutoff, now);
    total.deliveries += r.deliveries;
    total.heldNotifications += r.heldNotifications;
    total.inAppMessages += r.inAppMessages;
    total.streamNotifications += r.streamNotifications;
  }
  return total;
}
