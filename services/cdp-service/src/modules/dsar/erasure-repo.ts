/**
 * dsar/erasure-repo.ts — DEF-04: the cdp-owned half of a DPDP erasure.
 *
 * Erasure must leave nothing that identifies the data principal. The profile ROW survives
 * (cdp.dsar_requests and cdp.merge_queue reference it by FK and the register is the
 * statutory evidence that the request was discharged) but is irreversibly anonymised:
 * attributes and source lineage are overwritten and profile_type becomes `erased`. Every
 * row that is derived from or keyed to the person is hard-deleted: the event store,
 * phonetic name keys, predictive scores, anonymous-visitor (device/cookie hash) rows and
 * steward merge candidates. Identity links, device tokens and audience memberships are
 * removed by their own repos.
 *
 * Scope is the golden profile PLUS every profile folded into it (merged_from_ids) and the
 * anonymous shell profiles stitched into it, because a merge moves the loser's events and
 * identifiers onto the winner but leaves the loser's own row behind.
 *
 * Everything here is idempotent: a second run over an already-erased scope deletes and
 * rewrites nothing new, which is what lets the completion handler re-run it as a sweep.
 */
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { ScopedTx } from "../../shared/db.js";
import { eventStore } from "../events/schema.js";
import { profiles, profileScores } from "../profiles/schema.js";
import { anonymousVisitors, deviceTokens, identityGraph, profileNameKeys } from "../identity/schema.js";
import { segmentMemberships } from "../segments/schema.js";
import { mergeQueue } from "../steward/schema.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ERASED_PROFILE_TYPE = "erased";

export interface ErasureCounts {
  events: number;
  nameKeys: number;
  scores: number;
  visitors: number;
  mergeCandidates: number;
  profilesAnonymised: number;
}

/** The golden profile, every profile merged into it, and the anonymous shells stitched into it. */
export async function resolveScope(tx: ScopedTx, profileId: string, tenantId: string): Promise<string[]> {
  const rows = await tx
    .select({ merged: profiles.mergedFromIds })
    .from(profiles)
    .where(and(eq(profiles.id, profileId), eq(profiles.tenantId, tenantId)))
    .limit(1);
  const merged = (rows[0]?.merged ?? []).filter((id) => typeof id === "string" && UUID_RE.test(id));
  const shells = await tx
    .select({ id: anonymousVisitors.anonymousProfileId })
    .from(anonymousVisitors)
    .where(and(eq(anonymousVisitors.tenantId, tenantId), eq(anonymousVisitors.mergedIntoProfileId, profileId)));
  return [...new Set([profileId, ...merged, ...shells.map((s) => s.id)])];
}

/** Delete derived rows and anonymise the profile rows for every id in `scope`. */
export async function erasePersonalData(tx: ScopedTx, scope: string[], tenantId: string): Promise<ErasureCounts> {
  const events = await tx.delete(eventStore)
    .where(and(eq(eventStore.tenantId, tenantId), inArray(eventStore.profileId, scope)))
    .returning({ id: eventStore.id });
  const nameKeys = await tx.delete(profileNameKeys)
    .where(and(eq(profileNameKeys.tenantId, tenantId), inArray(profileNameKeys.profileId, scope)))
    .returning({ id: profileNameKeys.id });
  const scores = await tx.delete(profileScores)
    .where(and(eq(profileScores.tenantId, tenantId), inArray(profileScores.profileId, scope)))
    .returning({ id: profileScores.id });
  const visitors = await tx.delete(anonymousVisitors)
    .where(and(
      eq(anonymousVisitors.tenantId, tenantId),
      or(inArray(anonymousVisitors.anonymousProfileId, scope), inArray(anonymousVisitors.mergedIntoProfileId, scope)),
    ))
    .returning({ id: anonymousVisitors.id });
  const mergeCandidates = await tx.delete(mergeQueue)
    .where(and(
      eq(mergeQueue.tenantId, tenantId),
      or(inArray(mergeQueue.sourceProfileId, scope), inArray(mergeQueue.targetProfileId, scope)),
    ))
    .returning({ id: mergeQueue.id });
  const anonymised = await tx.update(profiles)
    .set({
      attributes: sql`'{}'::jsonb`,
      sourceLineage: sql`'[]'::jsonb`,
      profileType: ERASED_PROFILE_TYPE,
      updatedAt: new Date(),
      version: sql`${profiles.version} + 1`,
    })
    .where(and(
      eq(profiles.tenantId, tenantId),
      inArray(profiles.id, scope),
      // Idempotent: an already-erased, already-empty row is left untouched.
      sql`(${profiles.profileType} <> ${ERASED_PROFILE_TYPE} OR ${profiles.attributes} <> '{}'::jsonb OR ${profiles.sourceLineage} <> '[]'::jsonb)`,
    ))
    .returning({ id: profiles.id });
  return {
    events: events.length,
    nameKeys: nameKeys.length,
    scores: scores.length,
    visitors: visitors.length,
    mergeCandidates: mergeCandidates.length,
    profilesAnonymised: anonymised.length,
  };
}

async function count(tx: ScopedTx, from: unknown, where: unknown): Promise<number> {
  // Typed loosely: drizzle's table generics do not unify across the heterogeneous tables
  // counted below, and each call site passes a table/where pair built from the same schema.
  const rows = await (tx as unknown as {
    select: (s: unknown) => { from: (t: unknown) => { where: (w: unknown) => Promise<Array<{ n: number }>> } };
  }).select({ n: sql<number>`count(*)::int` }).from(from).where(where);
  return rows[0]?.n ?? 0;
}

/**
 * Rows still holding the data principal's data across `scope`. Zero means the cdp-owned
 * erasure is genuinely complete; the completion handler refuses to report `completed`
 * otherwise.
 */
export async function countResidue(tx: ScopedTx, scope: string[], tenantId: string): Promise<number> {
  const parts = await Promise.all([
    count(tx, eventStore, and(eq(eventStore.tenantId, tenantId), inArray(eventStore.profileId, scope))),
    count(tx, profileNameKeys, and(eq(profileNameKeys.tenantId, tenantId), inArray(profileNameKeys.profileId, scope))),
    count(tx, profileScores, and(eq(profileScores.tenantId, tenantId), inArray(profileScores.profileId, scope))),
    count(tx, anonymousVisitors, and(
      eq(anonymousVisitors.tenantId, tenantId),
      or(inArray(anonymousVisitors.anonymousProfileId, scope), inArray(anonymousVisitors.mergedIntoProfileId, scope)),
    )),
    count(tx, identityGraph, and(eq(identityGraph.tenantId, tenantId), inArray(identityGraph.profileId, scope))),
    count(tx, deviceTokens, and(eq(deviceTokens.tenantId, tenantId), inArray(deviceTokens.profileId, scope))),
    count(tx, segmentMemberships, and(eq(segmentMemberships.tenantId, tenantId), inArray(segmentMemberships.profileId, scope))),
    count(tx, profiles, and(
      eq(profiles.tenantId, tenantId),
      inArray(profiles.id, scope),
      sql`(${profiles.attributes} <> '{}'::jsonb OR ${profiles.sourceLineage} <> '[]'::jsonb)`,
    )),
  ]);
  return parts.reduce((a, b) => a + b, 0);
}
