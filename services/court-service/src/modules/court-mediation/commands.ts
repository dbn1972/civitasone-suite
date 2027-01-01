import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { httpError } from "../../shared/context.js";
import { encryptPii } from "../../shared/pii-crypto.js";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import { getCaseById } from "../case-registry/repo.js";
import * as repo from "./repo.js";
import {
  assertTransition, consentAllowsSessions, canWriteNotes, parsePaise, isOpen, type MediationStatus,
} from "./domain.js";
import {
  referBody, assignMediatorBody, consentBody, recordSessionBody, updateSessionBody, addNoteBody, settleBody, failBody, versionBody,
  type ReferBody, type AssignMediatorBody, type ConsentBody, type RecordSessionBody, type UpdateSessionBody, type AddNoteBody,
  type SettleBody, type FailBody, type VersionBody,
} from "./validators.js";

async function publish(ctx: RequestContext, topic: string, messageId: string, payload: Record<string, unknown>): Promise<void> {
  await queue.publish(topic, {
    messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { ...payload, tenantId: ctx.tenantId },
  });
}
const mid = (ctx: RequestContext, key: string): string => deterministicId(COURT_NAMESPACE, `${ctx.tenantId}:${key}`);

async function load(ctx: RequestContext, id: string): Promise<repo.MediationRow> {
  const cur = await repo.getMediation(ctx.tenantId, id);
  if (!cur) throw httpError("MEDIATION_NOT_FOUND", `Mediation not found: ${id}`);
  return cur;
}
function checkVersion(current: { version: number }, expected: number): void {
  if (current.version !== expected) {
    throw httpError("MEDIATION_VERSION_CONFLICT", `Expected version ${expected}, found ${current.version}`);
  }
}
/**
 * Mediator scoping: a principal acting ONLY as a `mediator` (no registrar/court_admin/super_admin role) may act on a
 * mediation solely if they are the mediator ASSIGNED to it. The flag is forwarded in the payload so the consumer
 * re-checks it against msg.actorId (same as the notes write path).
 */
const REGISTRY_OVERRIDE = ["registrar", "court_admin", "super_admin"];
function actingAsMediator(ctx: RequestContext): boolean {
  return ctx.roles.includes("mediator") && !ctx.roles.some((r) => REGISTRY_OVERRIDE.includes(r));
}
function assertAssignedMediator(ctx: RequestContext, cur: repo.MediationRow): boolean {
  const scoped = actingAsMediator(ctx);
  if (scoped && (cur.mediatorActorId === null || cur.mediatorActorId !== ctx.actorId)) {
    throw httpError("MEDIATION_NOTES_FORBIDDEN", "only the mediator assigned to this mediation may act on it");
  }
  return scoped;
}

function guardTransition(from: string, to: MediationStatus): void {
  try { assertTransition(from, to); } catch (e) { throw httpError("MEDIATION_INVALID_TRANSITION", (e as Error).message); }
}

export async function referMediation(ctx: RequestContext, caseId: string, input: ReferBody) {
  const b = referBody.parse(input);
  if (!(await getCaseById(ctx.tenantId, caseId))) throw httpError("CASE_NOT_FOUND", `Case not found: ${caseId}`);
  if (await repo.findOpenMediationForCase(ctx.tenantId, caseId)) {
    throw httpError("MEDIATION_INVALID", "an open mediation already exists for this case");
  }
  const id = randomUUID();
  await publish(ctx, COMMANDS.referMediation, id, {
    id, caseId, referredBy: b.referredBy ?? ctx.actorId, referralDate: b.referralDate,
    referralReason: b.referralReason, referralMode: b.referralMode, lokAdalatRef: b.lokAdalatRef ?? null,
  });
  return { accepted: true as const, mediationId: id };
}

export async function assignMediator(ctx: RequestContext, id: string, input: AssignMediatorBody) {
  const b = assignMediatorBody.parse(input);
  const cur = await load(ctx, id);
  checkVersion(cur, b.expectedVersion);
  guardTransition(cur.status, "mediator_assigned");
  await publish(ctx, COMMANDS.assignMediator, mid(ctx, `med-assign:${id}:${b.expectedVersion}`), {
    id, expectedVersion: b.expectedVersion, mediatorRefType: b.mediatorRefType, mediatorRefId: b.mediatorRefId,
    mediatorActorId: b.mediatorActorId ?? b.mediatorRefId, mediatorName: b.mediatorName ?? null,
  });
  return { accepted: true as const, mediationId: id };
}

export async function recordConsent(ctx: RequestContext, id: string, input: ConsentBody) {
  const b = consentBody.parse(input);
  const cur = await load(ctx, id);
  const scoped = assertAssignedMediator(ctx, cur);
  if (cur.status !== "mediator_assigned" && cur.status !== "in_session") {
    throw httpError("MEDIATION_INVALID_TRANSITION", `consent cannot be recorded while the mediation is '${cur.status}'`);
  }
  await publish(ctx, COMMANDS.recordMediationConsent, randomUUID(), {
    // nonce messageId: a same-day consented -> declined -> consented sequence must never dedupe (upsert is idempotent)
    id, scoped, partyId: b.partyId, partyActorId: b.partyActorId ?? null, decision: b.decision, decidedOn: b.decidedOn,
  });
  return { accepted: true as const, mediationId: id, partyId: b.partyId };
}

export async function recordSession(ctx: RequestContext, id: string, input: RecordSessionBody) {
  const b = recordSessionBody.parse(input);
  const cur = await load(ctx, id);
  const scoped = assertAssignedMediator(ctx, cur);
  if (cur.status !== "mediator_assigned" && cur.status !== "in_session") {
    throw httpError("MEDIATION_INVALID_TRANSITION", `a session cannot be recorded while the mediation is '${cur.status}'`);
  }
  const consents = await repo.listConsents(ctx.tenantId, id);
  const gate = consentAllowsSessions(consents.map((c) => c.decision));
  if (!gate.ok) throw httpError("MEDIATION_INVALID", `sessions require consent: ${gate.reason}`);
  const sessionId = randomUUID();
  await publish(ctx, COMMANDS.recordMediationSession, sessionId, {
    id, scoped, sessionId, sessionDate: b.sessionDate, mode: b.mode, locationRef: b.locationRef ?? null, status: b.status,
    attendedPartyIds: b.attendedPartyIds, mediatorAttended: b.mediatorAttended, outcome: b.outcome ?? null,
  });
  return { accepted: true as const, mediationId: id, sessionId };
}

export async function updateSession(ctx: RequestContext, id: string, sessionId: string, input: UpdateSessionBody) {
  const b = updateSessionBody.parse(input);
  const cur = await load(ctx, id);
  const scoped = assertAssignedMediator(ctx, cur);
  if (!isOpen(cur.status)) throw httpError("MEDIATION_INVALID_TRANSITION", `a session cannot be updated while the mediation is '${cur.status}'`);
  const s = await repo.getSession(ctx.tenantId, id, sessionId);
  if (!s) throw httpError("MEDIATION_NOT_FOUND", `Session not found: ${sessionId}`);
  checkVersion(s, b.expectedVersion);
  const status = b.status ?? s.status;
  if (b.outcome !== undefined && status !== "held") throw httpError("MEDIATION_INVALID", "an outcome can only be recorded for a held session");
  if (s.status !== "scheduled" && b.status !== undefined && b.status !== s.status) {
    throw httpError("MEDIATION_INVALID_TRANSITION", `session is already '${s.status}'`);
  }
  if (status === "held") {
    const gate = consentAllowsSessions((await repo.listConsents(ctx.tenantId, id)).map((c) => c.decision));
    if (!gate.ok) throw httpError("MEDIATION_INVALID", `sessions require consent: ${gate.reason}`);
  }
  await publish(ctx, COMMANDS.updateMediationSession, mid(ctx, `med-session-update:${sessionId}:${b.expectedVersion}`), { id, scoped, sessionId, ...b });
  return { accepted: true as const, mediationId: id, sessionId };
}

/**
 * CONFIDENTIAL note. The caller's identity is checked here too (defence in depth behind the route gate), and the body
 * is ENCRYPTED before publish so the queue, its DLQ and the table only ever carry ciphertext.
 */
export async function addNote(ctx: RequestContext, id: string, input: AddNoteBody) {
  const b = addNoteBody.parse(input);
  const cur = await load(ctx, id);
  if (!canWriteNotes(ctx, { mediatorActorId: cur.mediatorActorId })) {
    throw httpError("MEDIATION_NOTES_FORBIDDEN", "only the assigned mediator may write mediation notes");
  }
  if (!isOpen(cur.status) && cur.status !== "settled" && cur.status !== "failed") {
    throw httpError("MEDIATION_INVALID_TRANSITION", `notes cannot be added while the mediation is '${cur.status}'`);
  }
  if (b.sessionId && !(await repo.getSession(ctx.tenantId, id, b.sessionId))) {
    throw httpError("MEDIATION_INVALID", "sessionId does not belong to this mediation");
  }
  const noteId = randomUUID();
  await publish(ctx, COMMANDS.addMediationNote, noteId, {
    id, noteId, sessionId: b.sessionId ?? null, visibility: b.visibility, bodyEnc: encryptPii(b.body),
  });
  return { accepted: true as const, mediationId: id, noteId };
}

export async function settle(ctx: RequestContext, id: string, input: SettleBody) {
  const b = settleBody.parse(input);
  const cur = await load(ctx, id);
  const scoped = assertAssignedMediator(ctx, cur);
  checkVersion(cur, b.expectedVersion);
  guardTransition(cur.status, "settled");
  let amount: string | null = null;
  if (b.settlementAmountMinor !== undefined) {
    try { amount = parsePaise(b.settlementAmountMinor).toString(); } catch (e) { throw httpError("MEDIATION_INVALID", (e as Error).message); }
  }
  await publish(ctx, COMMANDS.settleMediation, mid(ctx, `med-settle:${id}:${b.expectedVersion}`), {
    id, scoped, expectedVersion: b.expectedVersion, settlementSummary: b.settlementSummary, settlementAmountMinor: amount,
    settlementDate: b.settlementDate, lokAdalatRef: b.lokAdalatRef ?? null,
  });
  return { accepted: true as const, mediationId: id };
}

export async function fail(ctx: RequestContext, id: string, input: FailBody) {
  const b = failBody.parse(input);
  const cur = await load(ctx, id);
  const scoped = assertAssignedMediator(ctx, cur);
  checkVersion(cur, b.expectedVersion);
  guardTransition(cur.status, "failed");
  await publish(ctx, COMMANDS.failMediation, mid(ctx, `med-fail:${id}:${b.expectedVersion}`), { id, scoped, ...b });
  return { accepted: true as const, mediationId: id };
}

export async function returnToCourt(ctx: RequestContext, id: string, input: VersionBody) {
  const b = versionBody.parse(input);
  const cur = await load(ctx, id);
  checkVersion(cur, b.expectedVersion);
  guardTransition(cur.status, "returned_to_court");
  await publish(ctx, COMMANDS.returnMediationToCourt, mid(ctx, `med-return:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, mediationId: id };
}

/** Hand the settlement to the order module (it creates the compromise decree — NOT this service). */
export async function referCompromise(ctx: RequestContext, id: string, input: VersionBody) {
  const b = versionBody.parse(input);
  const cur = await load(ctx, id);
  checkVersion(cur, b.expectedVersion);
  guardTransition(cur.status, "compromise_referred");
  await publish(ctx, COMMANDS.referMediationCompromise, mid(ctx, `med-compromise:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, mediationId: id };
}

/** §40/§41 access audit for a note read — published AND awaited before any note is returned (fail closed). */
export async function auditNotesRead(ctx: RequestContext, id: string, scope: "all" | "shared_only", count: number): Promise<void> {
  try {
    await publish(ctx, COMMANDS.auditMediationNotesRead, randomUUID(), { id, scope, count });
  } catch {
    throw httpError("AUDIT_UNAVAILABLE", "Mediation notes cannot be shown while the audit trail is unavailable");
  }
}
