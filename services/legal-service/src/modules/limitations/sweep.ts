import { randomUUID } from "node:crypto";
import { and, eq, gt, lt, lte } from "drizzle-orm";
import { NOTIFICATION_SEND, buildNotificationPayload } from "@civitasone/events";
import { runWithTenant } from "@civitasone/db";
import { SYSTEM_ACTOR_ID } from "@civitasone/outbox";
import { db, sqlClient } from "../../shared/db.js";
import { enqueue } from "../../shared/outbox.js";
import { EVENTS } from "../../topics.js";
import { limitationRules } from "./schema.js";

const AUDIT_TOPIC = "audit.event.record";
const DAY_MS = 86_400_000;

/**
 * DEF-58 / UAT CON-09: limitation-period alert sweep.
 *
 * Rules carried 30/15/7-day alert dates but nothing ever raised them. This sweep finds `active` rules whose
 * deadline is within 30 days (and not yet passed) and emits `legal.limitation.alert` plus a notification to
 * the rule owner when a threshold (30d -> stage 1, 15d -> 2, 7d -> 3) is newly crossed.
 *
 * Idempotent: a rule is claimed with UPDATE ... WHERE alert_stage < :stage RETURNING in the same transaction
 * that enqueues the event, so a repeated or concurrent sweep emits each threshold exactly once per rule. A
 * rule first seen late (e.g. 5 days out) gets one alert for its current stage, not a catch-up burst.
 */

export const ALERT_WINDOW_DAYS = 30;

/** Alert stage for the days left until the deadline: 3 (<=7d), 2 (<=15d), 1 (<=30d), else 0. */
export function alertStageFor(daysRemaining: number): number {
  if (daysRemaining <= 7) return 3;
  if (daysRemaining <= 15) return 2;
  if (daysRemaining <= ALERT_WINDOW_DAYS) return 1;
  return 0;
}
const LABELS = ["", "30d", "15d", "7d"] as const;

/** Tenants with at least one rule inside the alert window (SELECT-only platform-bypass policy, migration 0039). */
export async function tenantsWithApproachingLimitation(now: Date): Promise<string[]> {
  const horizon = new Date(now.getTime() + ALERT_WINDOW_DAYS * DAY_MS);
  const rows = await sqlClient.begin(async (s) => {
    await s`SELECT set_config('app.platform_bypass', 'true', true)`;
    return s<Array<{ tenant_id: string }>>`
      SELECT DISTINCT tenant_id FROM limitations.limitation_rules
      WHERE status = 'active' AND alert_stage < 3 AND deadline > ${now.toISOString()}::timestamptz AND deadline <= ${horizon.toISOString()}::timestamptz`;
  });
  return rows.map((r) => r.tenant_id);
}

async function sweepTenant(tenantId: string, now: Date): Promise<number> {
  const horizon = new Date(now.getTime() + ALERT_WINDOW_DAYS * DAY_MS);
  return db.transaction(async (tx) => {
    const candidates = await tx
      .select()
      .from(limitationRules)
      .where(and(
        eq(limitationRules.tenantId, tenantId),
        eq(limitationRules.status, "active"),
        lt(limitationRules.alertStage, 3),
        gt(limitationRules.deadline, now),
        lte(limitationRules.deadline, horizon),
      ));

    let emitted = 0;
    for (const rule of candidates) {
      const daysRemaining = Math.ceil((rule.deadline.getTime() - now.getTime()) / DAY_MS);
      const stage = alertStageFor(daysRemaining);
      if (stage <= rule.alertStage) continue;
      const claimed = await tx
        .update(limitationRules)
        .set({ alertStage: stage, updatedAt: now })
        .where(and(eq(limitationRules.id, rule.id), eq(limitationRules.status, "active"), lt(limitationRules.alertStage, stage)))
        .returning({ id: limitationRules.id });
      if (claimed.length === 0) continue;

      const correlationId = randomUUID();
      const alertLabel = LABELS[stage]!;
      const deadline = rule.deadline.toISOString();
      await enqueue(tx, {
        topic: EVENTS.limitationAlert, eventType: EVENTS.limitationAlert,
        tenantId, actorId: SYSTEM_ACTOR_ID, correlationId,
        payload: { ruleId: rule.id, matterId: rule.matterId, ruleType: rule.ruleType, deadline, daysRemaining, alertLabel },
      });
      await enqueue(tx, {
        topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
        tenantId, actorId: SYSTEM_ACTOR_ID, correlationId,
        payload: buildNotificationPayload({
          eventType: EVENTS.limitationAlert,
          recipient: rule.createdBy,
          recipientId: rule.createdBy,
          channel: "in_app",
          variables: { ruleId: rule.id, matterId: rule.matterId, alertLabel, deadline, daysRemaining: String(daysRemaining) },
        }),
      });
      await enqueue(tx, {
        topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
        tenantId, actorId: SYSTEM_ACTOR_ID, correlationId,
        payload: { service: "legal", action: "alert", resourceType: "limitation_rule", resourceId: rule.id, outcome: "success" },
      });
      emitted++;
    }
    return emitted;
  });
}

type SweepLog = { error: (o: unknown, m: string) => void };

/** One sweep pass over every tenant. One tenant failing must not stop the others; it is logged and retried next pass. */
export async function sweepLimitationAlerts(
  now: Date = new Date(),
  log?: SweepLog,
): Promise<{ emitted: number; failedTenants: number }> {
  let emitted = 0;
  let failedTenants = 0;
  for (const tenantId of await tenantsWithApproachingLimitation(now)) {
    try {
      emitted += await runWithTenant(tenantId, () => sweepTenant(tenantId, now));
    } catch (err) {
      failedTenants++;
      log?.error({ err, tenantId }, "limitation alert sweep: tenant failed");
    }
  }
  return { emitted, failedTenants };
}

/** Interval timer (same pattern as estab startRtiOverdueSweep). Default hourly; LEGAL_LIMITATION_SWEEP_MS overrides. */
export function startLimitationAlertSweep(
  log: SweepLog,
  intervalMs = Number(process.env.LEGAL_LIMITATION_SWEEP_MS ?? 3_600_000),
): NodeJS.Timeout {
  let running = false;
  const tick = (): void => {
    if (running) return;
    running = true;
    void sweepLimitationAlerts(new Date(), log)
      .catch((err) => log.error({ err }, "limitation alert sweep failed"))
      .finally(() => { running = false; });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  setTimeout(tick, 30_000).unref(); // first pass shortly after boot, not an hour later
  return timer;
}
