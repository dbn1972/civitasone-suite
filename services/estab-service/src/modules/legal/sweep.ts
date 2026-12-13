import { randomUUID } from "node:crypto";
import { and, eq, isNull, lt } from "drizzle-orm";
import { NOTIFICATION_SEND, buildNotificationPayload } from "@civitasone/events";
import { runWithTenant } from "@civitasone/db";
import { SYSTEM_ACTOR_ID } from "@civitasone/outbox";
import { db, sqlClient } from "../../shared/db.js";
import { enqueue } from "../../shared/outbox.js";
import { EVENTS } from "../../topics.js";
import { estabRtiRequests } from "./schema.js";

const AUDIT_TOPIC = "audit.event.record";
const DAY_MS = 86_400_000;

type SweepLog = { error: (o: unknown, m: string) => void };

/**
 * Calendar date (YYYY-MM-DD) of `d` in Asia/Kolkata. RTI deadlines are Indian local dates, so the overdue
 * boundary rolls at IST midnight (18:30 UTC), not UTC midnight (which lagged alerts by ~5.5h).
 */
export function istDateString(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/**
 * DEF-59 / UAT EST-08, CIT-06: RTI overdue sweep.
 *
 * `estab.rti.overdue` was declared but never emitted. This sweep finds RTI requests that are still
 * `pending` after their statutory response date (`deadline`, created + 30 days; the deadline day itself
 * is still in time) and emits `estab.rti.overdue` plus a notification to the CPIO.
 *
 * Idempotent: a request is claimed with UPDATE ... WHERE overdue_notified_at IS NULL RETURNING in the
 * same transaction that enqueues the event, so a repeated or concurrent sweep emits exactly once per
 * request (a second sweep's UPDATE re-checks the predicate after the first commits and matches 0 rows).
 * The request's `status` is left `pending` so the CPIO can still respond.
 */

/** Tenants that have at least one un-alerted overdue RTI (SELECT-only platform-bypass policy, migration 0063). */
export async function tenantsWithOverdueRti(today: string): Promise<string[]> {
  const rows = await sqlClient.begin(async (s) => {
    await s`SELECT set_config('app.platform_bypass', 'true', true)`;
    return s<Array<{ tenant_id: string }>>`
      SELECT DISTINCT tenant_id FROM legal.estab_rti_requests
      WHERE status = 'pending' AND overdue_notified_at IS NULL AND deadline < ${today}::date`;
  });
  return rows.map((r) => r.tenant_id);
}

async function sweepTenant(tenantId: string, now: Date, today: string): Promise<number> {
  return db.transaction(async (tx) => {
    const claimed = await tx
      .update(estabRtiRequests)
      .set({ overdueNotifiedAt: now, updatedAt: now })
      .where(and(
        eq(estabRtiRequests.tenantId, tenantId),
        eq(estabRtiRequests.status, "pending"),
        isNull(estabRtiRequests.overdueNotifiedAt),
        lt(estabRtiRequests.deadline, today),
      ))
      .returning({
        id: estabRtiRequests.id, rtiNo: estabRtiRequests.rtiNo,
        cpioRef: estabRtiRequests.cpioRef, deadline: estabRtiRequests.deadline,
      });

    for (const r of claimed) {
      const correlationId = randomUUID();
      const daysOverdue = Math.max(1, Math.round((Date.parse(today) - Date.parse(r.deadline)) / DAY_MS));
      await enqueue(tx, {
        topic: EVENTS.rtiOverdue, eventType: EVENTS.rtiOverdue,
        tenantId, actorId: SYSTEM_ACTOR_ID, correlationId,
        payload: { rtiId: r.id, rtiNo: r.rtiNo, cpioRef: r.cpioRef, deadline: r.deadline, daysOverdue },
      });
      await enqueue(tx, {
        topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
        tenantId, actorId: SYSTEM_ACTOR_ID, correlationId,
        payload: buildNotificationPayload({
          eventType: EVENTS.rtiOverdue,
          recipient: r.cpioRef,
          recipientId: r.cpioRef,
          variables: { rtiId: r.id, rtiNo: r.rtiNo, deadline: r.deadline, daysOverdue: String(daysOverdue) },
        }),
      });
      await enqueue(tx, {
        topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
        tenantId, actorId: SYSTEM_ACTOR_ID, correlationId,
        payload: { service: "estab", action: "overdue", resourceType: "rti", resourceId: r.id, outcome: "success" },
      });
    }
    return claimed.length;
  });
}

/** One sweep pass over every tenant. One tenant failing must not stop the others; the next pass retries it. */
export async function sweepOverdueRti(
  now: Date = new Date(),
  log: SweepLog = { error: () => undefined },
): Promise<{ emitted: number; failedTenants: number }> {
  const today = istDateString(now);
  let emitted = 0;
  let failedTenants = 0;
  for (const tenantId of await tenantsWithOverdueRti(today)) {
    try {
      emitted += await runWithTenant(tenantId, () => sweepTenant(tenantId, now, today));
    } catch (err) {
      failedTenants++;
      log.error({ tenantId, err }, "rti overdue sweep: tenant failed");
    }
  }
  return { emitted, failedTenants };
}

/** Interval timer (same pattern as billing startDunningSweep). Default hourly; ESTAB_RTI_SWEEP_MS overrides. */
export function startRtiOverdueSweep(
  log: SweepLog,
  intervalMs = Number(process.env.ESTAB_RTI_SWEEP_MS ?? 3_600_000),
): NodeJS.Timeout {
  let running = false;
  const tick = (): void => {
    if (running) return;
    running = true;
    void sweepOverdueRti(new Date(), log)
      .then((r) => { if (r.failedTenants > 0) log.error({ failedTenants: r.failedTenants }, "rti overdue sweep: tenant(s) failed"); })
      .catch((err) => log.error({ err }, "rti overdue sweep failed"))
      .finally(() => { running = false; });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  setTimeout(tick, 30_000).unref(); // first pass shortly after boot, not an hour later
  return timer;
}
