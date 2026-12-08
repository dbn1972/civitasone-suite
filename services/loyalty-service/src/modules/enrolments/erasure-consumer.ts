/**
 * enrolments/erasure-consumer.ts: DEF-04. Purge a data principal's loyalty data when
 * cdp-service reports a DPDP erasure (`cdp.profile.erased`).
 *
 * Loyalty keys the person by the cdp profile id: enrolments.profile_id directly, and
 * accruals, tier assignments and redemptions through the enrolment (redemptions also by
 * the legacy member_id). All of it is the data principal's activity history, so it is
 * hard-deleted, children first. The audit record carries only the dsarId and counts,
 * never the profile id.
 */
import { and, eq, inArray, or } from "drizzle-orm";
import type { CommandEnvelope, Queue } from "@civitasone/queue";
import { z } from "zod";
import { pino } from "pino";
import { db, type ScopedTx } from "../../shared/db.js";
import { markProcessed } from "../../shared/outbox.js";
import { writeAudit } from "../../shared/audit.js";
import { cache } from "../../shared/infra.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import { enrolments } from "./schema.js";
import { accruals } from "../accruals/schema.js";
import { tierAssignments } from "../tiers/schema.js";
import { redemptions } from "../redemptions/schema.js";

const log = pino({ name: "loyalty.enrolments.erasure" });

const erasedSchema = z.object({
  dsarId: z.string().uuid(),
  profileId: z.string().uuid(),
});

export interface LoyaltyErasureCounts {
  enrolments: number;
  accruals: number;
  tierAssignments: number;
  redemptions: number;
}

/** Delete every loyalty row keyed to the profile. Returns the enrolment ids that were removed. */
export async function purgeProfile(
  tx: ScopedTx,
  tenantId: string,
  profileId: string,
): Promise<{ enrolmentIds: string[]; counts: LoyaltyErasureCounts }> {
  const owned = await tx
    .select({ id: enrolments.id })
    .from(enrolments)
    .where(and(eq(enrolments.tenantId, tenantId), eq(enrolments.profileId, profileId)));
  const enrolmentIds = owned.map((r) => r.id);

  const redeemed = await tx.delete(redemptions)
    .where(and(
      eq(redemptions.tenantId, tenantId),
      enrolmentIds.length > 0
        ? or(eq(redemptions.memberId, profileId), inArray(redemptions.enrolmentId, enrolmentIds))
        : eq(redemptions.memberId, profileId),
    ))
    .returning({ id: redemptions.id });

  let accrualCount = 0;
  let tierCount = 0;
  let enrolmentCount = 0;
  if (enrolmentIds.length > 0) {
    accrualCount = (await tx.delete(accruals)
      .where(and(eq(accruals.tenantId, tenantId), inArray(accruals.enrolmentId, enrolmentIds)))
      .returning({ id: accruals.id })).length;
    tierCount = (await tx.delete(tierAssignments)
      .where(and(eq(tierAssignments.tenantId, tenantId), inArray(tierAssignments.enrolmentId, enrolmentIds)))
      .returning({ id: tierAssignments.id })).length;
    enrolmentCount = (await tx.delete(enrolments)
      .where(and(eq(enrolments.tenantId, tenantId), inArray(enrolments.id, enrolmentIds)))
      .returning({ id: enrolments.id })).length;
  }
  return {
    enrolmentIds,
    counts: { enrolments: enrolmentCount, accruals: accrualCount, tierAssignments: tierCount, redemptions: redeemed.length },
  };
}

export async function handleProfileErased(msg: CommandEnvelope<unknown>): Promise<void> {
  const parsed = erasedSchema.safeParse(msg.payload);
  if (!parsed.success) {
    log.warn({ messageId: msg.messageId, outcome: "skipped_invalid_payload" }, "profile erased rejected");
    return;
  }
  const p = parsed.data;
  let enrolmentIds: string[] = [];
  await db.transaction(async (tx) => {
    if (!(await markProcessed(tx, msg.messageId))) return;
    const r = await purgeProfile(tx, msg.tenantId, p.profileId);
    enrolmentIds = r.enrolmentIds;
    await writeAudit(
      tx,
      { tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId },
      {
        action: "enrolment.erase_data_principal",
        resourceType: "dsar_request",
        resourceId: p.dsarId,
        details: { ...r.counts },
      },
    );
  });
  for (const id of enrolmentIds) await cache.invalidate(cache.makeKey(msg.tenantId, "enrolment", id));
  log.info({ dsarId: p.dsarId, enrolments: enrolmentIds.length }, "profile erased: loyalty data purged");
}

export function registerErasureConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);
  queue.subscribe(CONSUMED_EVENTS.profileErased, handleProfileErased);
}
