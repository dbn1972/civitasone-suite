/**
 * nba/erasure-consumer.ts: DEF-04. Purge a data principal's recommendation data when
 * cdp-service reports a DPDP erasure (`cdp.profile.erased`).
 *
 * The person is the cdp profile id: recommendations.profile_id, predictive scores
 * (subject_type 'profile'), and the cross-sell experiment exposures/attributions
 * (subject_id). Feedback and collateral links hang off the person's recommendations
 * (feedback.reason is free text), so they go with them. Account-level rows
 * (health_scores, account_intelligence) are not about a person and are untouched.
 * The audit record carries only the dsarId and counts, never the profile id.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { CommandEnvelope, Queue } from "@civitasone/queue";
import { z } from "zod";
import { pino } from "pino";
import { db, type ScopedTx } from "../../shared/db.js";
import { markProcessed } from "../../shared/outbox.js";
import { writeAudit } from "../../shared/audit.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import { recommendations } from "./schema.js";
import { recommendationFeedback } from "../feedback/schema.js";
import { collateralLinks } from "../collateral/schema.js";
import { predictiveScores } from "../predictive/schema.js";
import { crossSellExposures, crossSellAttributions } from "../measurement/schema.js";

const log = pino({ name: "recommendation.nba.erasure" });

const erasedSchema = z.object({
  dsarId: z.string().uuid(),
  profileId: z.string().uuid(),
});

export interface RecommendationErasureCounts {
  recommendations: number;
  feedback: number;
  collateralLinks: number;
  predictiveScores: number;
  exposures: number;
  attributions: number;
}

export async function purgeProfile(
  tx: ScopedTx,
  tenantId: string,
  profileId: string,
): Promise<RecommendationErasureCounts> {
  const owned = await tx
    .select({ id: recommendations.id })
    .from(recommendations)
    .where(and(eq(recommendations.tenantId, tenantId), eq(recommendations.profileId, profileId)));
  const recIds = owned.map((r) => r.id);

  let feedback = 0;
  let links = 0;
  let recs = 0;
  if (recIds.length > 0) {
    feedback = (await tx.delete(recommendationFeedback)
      .where(and(eq(recommendationFeedback.tenantId, tenantId), inArray(recommendationFeedback.recommendationId, recIds)))
      .returning({ id: recommendationFeedback.id })).length;
    links = (await tx.delete(collateralLinks)
      .where(and(eq(collateralLinks.tenantId, tenantId), inArray(collateralLinks.recommendationId, recIds)))
      .returning({ id: collateralLinks.id })).length;
    recs = (await tx.delete(recommendations)
      .where(and(eq(recommendations.tenantId, tenantId), inArray(recommendations.id, recIds)))
      .returning({ id: recommendations.id })).length;
  }
  const scores = await tx.delete(predictiveScores)
    .where(and(
      eq(predictiveScores.tenantId, tenantId),
      eq(predictiveScores.subjectType, "profile"),
      eq(predictiveScores.subjectId, profileId),
    ))
    .returning({ id: predictiveScores.id });
  const attributions = await tx.delete(crossSellAttributions)
    .where(and(eq(crossSellAttributions.tenantId, tenantId), eq(crossSellAttributions.subjectId, profileId)))
    .returning({ id: crossSellAttributions.id });
  const exposures = await tx.delete(crossSellExposures)
    .where(and(eq(crossSellExposures.tenantId, tenantId), eq(crossSellExposures.subjectId, profileId)))
    .returning({ id: crossSellExposures.id });
  return {
    recommendations: recs,
    feedback,
    collateralLinks: links,
    predictiveScores: scores.length,
    exposures: exposures.length,
    attributions: attributions.length,
  };
}

export async function handleProfileErased(msg: CommandEnvelope<unknown>): Promise<void> {
  const parsed = erasedSchema.safeParse(msg.payload);
  if (!parsed.success) {
    log.warn({ messageId: msg.messageId, outcome: "skipped_invalid_payload" }, "profile erased rejected");
    return;
  }
  const p = parsed.data;
  await db.transaction(async (tx) => {
    if (!(await markProcessed(tx, msg.messageId))) return;
    const counts = await purgeProfile(tx, msg.tenantId, p.profileId);
    await writeAudit(
      tx,
      { tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId },
      {
        action: "recommendation.erase_data_principal",
        resourceType: "dsar_request",
        resourceId: p.dsarId,
        details: { ...counts },
      },
    );
  });
  log.info({ dsarId: p.dsarId }, "profile erased: recommendation data purged");
}

export function registerErasureConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);
  queue.subscribe(CONSUMED_EVENTS.profileErased, handleProfileErased);
}
