/**
 * dsar/consumer.ts — CDP-011 handlers for raise + complete.
 */
import type { CommandEnvelope, Queue } from "@civitasone/queue";
import { z } from "zod";
import { pino } from "pino";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { writeAudit } from "../../shared/audit.js";
import { cache } from "../../shared/infra.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as deviceRepo from "../identity/device-repo.js";
import * as identityRepo from "../identity/repo.js";
import * as membershipRepo from "../segments/membership-repo.js";
import * as erasureRepo from "./erasure-repo.js";
import { DSAR_REQUEST_TYPES, requiresDownstreamPurge, requiresErasure } from "./domain.js";

const log = pino({ name: "cdp.dsar.consumer" });

function ctxOf(msg: { tenantId: string; actorId: string; correlationId: string }) {
  return { tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
}

type PurgeCounts = {
  deviceTokens: number; identityLinks: number; memberships: number;
  events: number; profilesAnonymised: number; other: number;
};

type Tx = Parameters<typeof erasureRepo.resolveScope>[0];

/**
 * DEF-04: erase every cdp-owned trace of the data principal (golden profile, profiles
 * merged into it, stitched anonymous shells). Returns the scope that was erased so the
 * caller can verify it.
 */
async function purgeCdpData(tx: Tx, tenantId: string, profileId: string, counts: PurgeCounts): Promise<string[]> {
  const scope = await erasureRepo.resolveScope(tx, profileId, tenantId);
  for (const id of scope) {
    counts.deviceTokens += await deviceRepo.deleteByProfile(tx, id, tenantId);
    counts.identityLinks += await identityRepo.deleteByProfile(tx, id, tenantId);
    counts.memberships += await membershipRepo.deleteByProfile(tx, id, tenantId);
  }
  const r = await erasureRepo.erasePersonalData(tx, scope, tenantId);
  counts.events += r.events;
  counts.profilesAnonymised += r.profilesAnonymised;
  counts.other += r.nameKeys + r.scores + r.visitors + r.mergeCandidates;
  return scope;
}

async function enqueueProfileErased(
  tx: Tx,
  msg: { tenantId: string; actorId: string; correlationId: string },
  dsarId: string,
  profileId: string,
): Promise<void> {
  await enqueue(tx, {
    topic: EVENTS.profileErased,
    eventType: EVENTS.profileErased,
    tenantId: msg.tenantId,
    actorId: msg.actorId,
    correlationId: msg.correlationId,
    payload: { dsarId, profileId, erasedAt: new Date().toISOString() },
  });
}

const raiseSchema = z.object({
  dsarId: z.string().uuid(),
  profileId: z.string().uuid(),
  requestType: z.enum(DSAR_REQUEST_TYPES),
  reason: z.string().nullable().optional(),
});

const completeSchema = z.object({
  dsarId: z.string().uuid(),
  version: z.number().int().min(1),
  note: z.string().optional(),
});

export async function handleRaiseDsar(msg: CommandEnvelope<unknown>): Promise<void> {
  const parsed = raiseSchema.safeParse(msg.payload);
  if (!parsed.success) {
    log.warn({ messageId: msg.messageId, outcome: "skipped_invalid_payload" }, "dsar raise rejected");
    return;
  }
  const p = parsed.data;
  const purged: PurgeCounts = {
    deviceTokens: 0, identityLinks: 0, memberships: 0,
    events: 0, profilesAnonymised: 0, other: 0,
  };
  let started = false;

  await db.transaction(async (tx) => {
    if (!(await markProcessed(tx, msg.messageId))) return;

    await repo.insert(tx, {
      id: p.dsarId,
      tenantId: msg.tenantId,
      profileId: p.profileId,
      requestType: p.requestType,
      status: "pending",
      reason: p.reason ?? null,
    });

    await enqueue(tx, {
      topic: EVENTS.dsarRaised,
      eventType: EVENTS.dsarRaised,
      tenantId: msg.tenantId,
      actorId: msg.actorId,
      correlationId: msg.correlationId,
      payload: { dsarId: p.dsarId, profileId: p.profileId, requestType: p.requestType, status: "pending" },
    });

    const ok = await repo.startProcessing(tx, p.dsarId, msg.tenantId, 1);
    if (!ok) return;

    if (requiresErasure(p.requestType)) {
      await purgeCdpData(tx, msg.tenantId, p.profileId, purged);
      await enqueueProfileErased(tx, msg, p.dsarId, p.profileId);
    } else if (requiresDownstreamPurge(p.requestType)) {
      purged.memberships = await membershipRepo.deleteByProfile(tx, p.profileId, msg.tenantId);
    }

    await enqueue(tx, {
      topic: EVENTS.dsarInProgress,
      eventType: EVENTS.dsarInProgress,
      tenantId: msg.tenantId,
      actorId: msg.actorId,
      correlationId: msg.correlationId,
      payload: {
        dsarId: p.dsarId,
        profileId: p.profileId,
        requestType: p.requestType,
        status: "in_progress",
        purgeDownstream: requiresDownstreamPurge(p.requestType),
        purged: { ...purged },
      },
    });
    await writeAudit(tx, ctxOf(msg), {
      action: "dsar_raised",
      resourceType: "dsar_request",
      resourceId: p.dsarId,
      details: { profileId: p.profileId, requestType: p.requestType, purged },
    });
    started = true;
  });

  if (started) {
    await cache.invalidate(cache.makeKey(msg.tenantId, "profile_summary", p.profileId));
    await cache.invalidate(cache.makeKey(msg.tenantId, "profile", p.profileId));
    await cache.invalidate(cache.makeKey(msg.tenantId, "profile_lineage", p.profileId));
  }
  log.info({ dsarId: p.dsarId, started }, "dsar raise handled");
}

export async function handleCompleteDsar(msg: CommandEnvelope<unknown>): Promise<void> {
  const parsed = completeSchema.safeParse(msg.payload);
  if (!parsed.success) {
    log.warn({ messageId: msg.messageId, outcome: "skipped_invalid_payload" }, "dsar complete rejected");
    return;
  }
  const p = parsed.data;
  const completedAt = new Date();

  await db.transaction(async (tx) => {
    if (!(await markProcessed(tx, msg.messageId))) return;
    const existing = await repo.findByIdTx(tx, p.dsarId, msg.tenantId);
    if (!existing) return;
    const ok = await repo.complete(tx, p.dsarId, msg.tenantId, p.version, completedAt);
    if (!ok) return;
    if (requiresErasure(existing.requestType)) {
      // DEF-04: never report an erasure done while the data remains. Re-run the (idempotent)
      // purge to sweep anything an in-flight ingest wrote after the raise, then verify.
      const sweep: PurgeCounts = { deviceTokens: 0, identityLinks: 0, memberships: 0, events: 0, profilesAnonymised: 0, other: 0 };
      const scope = await purgeCdpData(tx, msg.tenantId, existing.profileId, sweep);
      const residue = await erasureRepo.countResidue(tx, scope, msg.tenantId);
      if (residue > 0) {
        // Throwing rolls the transaction back: the request stays in_progress and the
        // inbox mark is undone, so the delivery is retried rather than silently dropped.
        throw new Error(`dsar ${p.dsarId}: erasure verification failed, ${residue} row(s) still hold the data principal's data`);
      }
      await enqueueProfileErased(tx, msg, p.dsarId, existing.profileId);
      await erasureRepo.scrubRequestFreeText(tx, p.dsarId, msg.tenantId);
    }

    await enqueue(tx, {
      topic: EVENTS.dsarCompleted,
      eventType: EVENTS.dsarCompleted,
      tenantId: msg.tenantId,
      actorId: msg.actorId,
      correlationId: msg.correlationId,
      payload: {
        dsarId: p.dsarId,
        profileId: existing.profileId,
        requestType: existing.requestType,
        completedAt: completedAt.toISOString(),
        purgeDownstream: requiresDownstreamPurge(existing.requestType),
      },
    });
    await writeAudit(tx, ctxOf(msg), {
      action: "dsar_completed",
      resourceType: "dsar_request",
      resourceId: p.dsarId,
      details: { note: p.note ?? null },
    });
  });
  log.info({ dsarId: p.dsarId }, "dsar complete handled");
}

export function registerDsarConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);
  queue.subscribe(COMMANDS.raiseDsar, handleRaiseDsar);
  queue.subscribe(COMMANDS.completeDsar, handleCompleteDsar);
}
