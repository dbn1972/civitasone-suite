import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS, RESOURCE } from "../../topics.js";
import type { CreateSessionBody } from "./validators.js";

export type Accepted = { id: string; status: string; correlationId: string };

// SEC-015: `id` defaults to a random uuid (pre-existing behaviour, still used
// by the admin-creates-a-session-for-another-user path, which has no way to
// know that other user's Keycloak `sid`). The self-service login path
// (routes.ts, ctx.actorId === body.userId) instead passes the caller's own
// verified `sid` explicitly, so the row this creates is the one SEC-006's
// denylist can actually correlate a revoke against. Reusing `id` as
// `messageId` is deliberate, not incidental: it's this codebase's existing
// EVT-4 idempotency pattern (see idempotentId's doc-comment) -- a repeat
// createSession call for the same sid (e.g. Keycloak SSO silently reissuing
// a fresh access token for an existing session on a second /authorize
// round-trip) dedupes at the consumer via _inbox.processed instead of
// attempting a second insert.
export async function createSession(ctx: RequestContext, body: CreateSessionBody, id: string = randomUUID()): Promise<Accepted> {
  const expiresAt = new Date(Date.now() + body.ttlSeconds * 1000).toISOString();
  await queue.publish(COMMANDS.createSession, {
    messageId: id, type: COMMANDS.createSession, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, userId: body.userId, ip: body.ip, device: body.device ?? null, mfaMethod: body.mfaMethod ?? null, trusted: body.trusted, expiresAt },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function revokeSession(ctx: RequestContext, id: string, reason?: string): Promise<Accepted> {
  await queue.publish(COMMANDS.revokeSession, {
    messageId: randomUUID(),
    type: COMMANDS.revokeSession, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { id, reason: reason ?? null },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, RESOURCE.session, id));
  await invalidateSessionLists(ctx.tenantId);
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

async function invalidateSessionLists(tenantId: string): Promise<void> {
  for (const k of ["list:50", "list:all:50", "list:active:500", "list:active:50"]) {
    await cache.invalidate(cache.makeKey(tenantId, RESOURCE.session, k));
  }
}

/**
 * Owner decision #21: record that a security admin revealed a session's clear
 * IP. Published BEFORE the value is returned, so a queue failure means no
 * reveal (fail closed); the consumer writes the audit event via the outbox.
 */
export async function recordSessionIpReveal(ctx: RequestContext, id: string, reason: string): Promise<Accepted> {
  await queue.publish(COMMANDS.revealSessionIp, {
    messageId: randomUUID(),
    type: COMMANDS.revealSessionIp, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { id, reason },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

// Revoke-all (P0 security): enqueue a single command carrying the target user.
// The consumer enumerates + revokes that user's active sessions inside one
// transaction and emits the audit via the outbox. Returns the userId as the
// accepted resource id so the caller can correlate.
export async function revokeAllSessions(ctx: RequestContext, userId: string, reason?: string): Promise<Accepted> {
  await queue.publish(COMMANDS.revokeAllSessions, {
    messageId: randomUUID(),
    type: COMMANDS.revokeAllSessions, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { userId, reason: reason ?? null },
  });
  // The session list cache for this tenant is rebuilt on next read; invalidate
  // the per-user/listing keys so a refresh reflects the revocations.
  await invalidateSessionLists(ctx.tenantId);
  return { id: userId, status: "accepted", correlationId: ctx.correlationId };
}
