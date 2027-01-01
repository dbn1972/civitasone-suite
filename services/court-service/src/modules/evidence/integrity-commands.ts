/**
 * evidence integrity commands (CQRS write side). Each does its synchronous, honest pre-checks
 * (404 / 409 / 422 / 403) against the same domain guards the consumer enforces, then publishes.
 * messageIds are deterministic over the intent so a retried request is a no-op downstream.
 */
import { createHash, randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { HttpError, httpError } from "../../shared/context.js";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import * as repo from "./repo.js";
import * as irepo from "./integrity-repo.js";
import {
  decideAccess, canChangeClassification, assertDeciderNotRaiser, assertNoActiveHold, assertNotDisposed, assertSealable, assertUnsealable,
  assertClassificationChange, assertObjectionTransition, assertHoldReleasable, LegalHoldError,
  type ObjectionStatus, type Classification,
} from "./integrity-domain.js";
import { verifyEvidenceDsc } from "./integrity-dsc.js";
import type * as v from "./integrity-validators.js";

export type Accepted = { accepted: true; evidenceId?: string; id?: string };

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const mid = (ctx: RequestContext, ...parts: (string | number)[]) =>
  deterministicId(COURT_NAMESPACE, `${ctx.tenantId}:${parts.join(":")}`);

async function publish(ctx: RequestContext, topic: string, messageId: string, payload: Record<string, unknown>): Promise<void> {
  await queue.publish(topic, {
    messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { ...payload, tenantId: ctx.tenantId },
  });
}

async function load(ctx: RequestContext, id: string, opts: { allowDisposed?: boolean } = {}) {
  const ev = await repo.getEvidence(ctx.tenantId, id);
  if (!ev) throw httpError("EVIDENCE_NOT_FOUND", `Evidence not found: ${id}`);
  // §40: a caller who may not view this exhibit must not be able to act on it, nor learn it exists —
  // indistinguishable from a missing item (404), like the list endpoints that silently filter it out.
  const access = decideAccess(
    { roles: ctx.roles, actorId: ctx.actorId },
    { classification: ev.classification, submittedBy: ev.submittedBy, hasRedactedVersion: ev.redactedVersionNo != null },
  );
  if (!access.allowed) throw httpError("EVIDENCE_NOT_FOUND", `Evidence not found: ${id}`);
  if (!opts.allowDisposed) {
    try { assertNotDisposed(ev.disposedAt); } catch (e) { throw new HttpError(409, "EVIDENCE_DISPOSED", (e as Error).message); }
  }
  return ev;
}
/** Run the exhibit access check for a child record (hold/objection); a hidden exhibit hides the child too. */
async function hiddenAs404(ctx: RequestContext, evidenceId: string, notFound: () => HttpError): Promise<void> {
  try { await load(ctx, evidenceId, { allowDisposed: true }); } catch (e) {
    if (e instanceof HttpError && e.status === 404) throw notFound();
    throw e;
  }
}
function domain(code: string, status: number, fn: () => void): void {
  try { fn(); } catch (e) {
    if (e instanceof LegalHoldError) throw new HttpError(409, "EVIDENCE_LEGAL_HOLD", e.message, { holdIds: e.holdIds });
    throw new HttpError(status, code, (e as Error).message);
  }
}
function checkVersion(current: number, expected: number): void {
  if (current !== expected) throw httpError("EVIDENCE_VERSION_CONFLICT", `Expected version ${expected}, found ${current}`);
}

export async function recordCustody(ctx: RequestContext, id: string, b: v.RecordCustodyBody): Promise<Accepted> {
  await load(ctx, id);
  await publish(ctx, COMMANDS.recordEvidenceCustody, randomUUID(), { evidenceId: id, ...b, holder: b.holder });
  return { accepted: true, evidenceId: id };
}
export async function transferCustody(ctx: RequestContext, id: string, b: v.TransferCustodyBody): Promise<Accepted> {
  await load(ctx, id);
  await publish(ctx, COMMANDS.transferEvidenceCustody, randomUUID(), { evidenceId: id, ...b });
  return { accepted: true, evidenceId: id };
}

export async function placeHold(ctx: RequestContext, target: { evidenceId?: string; caseId?: string }, b: v.PlaceHoldBody): Promise<Accepted> {
  let caseId = target.caseId;
  if (target.evidenceId) caseId = (await load(ctx, target.evidenceId, { allowDisposed: true })).caseId;
  if (!caseId) throw httpError("CASE_NOT_FOUND", "caseId required");
  const holdId = mid(ctx, "evidence-hold", target.evidenceId ?? `case:${caseId}`, sha(b.reason));
  await publish(ctx, COMMANDS.placeEvidenceLegalHold, holdId, { holdId, caseId, evidenceId: target.evidenceId ?? null, reason: b.reason });
  return { accepted: true, id: holdId, ...(target.evidenceId ? { evidenceId: target.evidenceId } : {}) };
}
export async function releaseHold(ctx: RequestContext, holdId: string, b: v.ReleaseHoldBody): Promise<Accepted> {
  const hold = await irepo.getHold(ctx.tenantId, holdId);
  if (!hold) throw new HttpError(404, "EVIDENCE_HOLD_NOT_FOUND", `Legal hold not found: ${holdId}`);
  if (hold.evidenceId) await hiddenAs404(ctx, hold.evidenceId, () => new HttpError(404, "EVIDENCE_HOLD_NOT_FOUND", `Legal hold not found: ${holdId}`));
  if (hold.status !== "released") {
    domain("EVIDENCE_HOLD_INVALID_TRANSITION", 422, () => assertHoldReleasable(hold.status));
    checkVersion(hold.version, b.expectedVersion);
  }
  await publish(ctx, COMMANDS.releaseEvidenceLegalHold, mid(ctx, "evidence-hold-release", holdId, b.expectedVersion), { holdId, ...b });
  return { accepted: true, id: holdId };
}

export async function raiseObjection(ctx: RequestContext, id: string, b: v.RaiseObjectionBody): Promise<Accepted> {
  await load(ctx, id);
  const objectionId = mid(ctx, "evidence-objection", id, ctx.actorId, sha(b.grounds));
  await publish(ctx, COMMANDS.raiseEvidenceObjection, objectionId, { objectionId, evidenceId: id, ...b });
  return { accepted: true, id: objectionId, evidenceId: id };
}
export async function decideObjection(ctx: RequestContext, objectionId: string, b: v.DecideObjectionBody): Promise<Accepted> {
  const obj = await irepo.getObjection(ctx.tenantId, objectionId);
  if (!obj) throw new HttpError(404, "EVIDENCE_OBJECTION_NOT_FOUND", `Objection not found: ${objectionId}`);
  await hiddenAs404(ctx, obj.evidenceId, () => new HttpError(404, "EVIDENCE_OBJECTION_NOT_FOUND", `Objection not found: ${objectionId}`));
  // Maker-checker runs UNCONDITIONALLY (even on an already-decided retry), before the version/transition checks.
  domain("MAKER_CHECKER_VIOLATION", 403, () => assertDeciderNotRaiser(obj.raisedBy, ctx.actorId));
  if (obj.status !== b.decision) {
    checkVersion(obj.version, b.expectedVersion);
    domain("EVIDENCE_OBJECTION_INVALID_TRANSITION", 422, () => assertObjectionTransition(obj.status, b.decision as ObjectionStatus));
  }
  await publish(ctx, COMMANDS.decideEvidenceObjection, mid(ctx, "evidence-objection-decide", objectionId, b.decision, b.expectedVersion), { objectionId, evidenceId: obj.evidenceId, ...b });
  return { accepted: true, id: objectionId, evidenceId: obj.evidenceId };
}

export async function addVersion(ctx: RequestContext, id: string, b: v.AddVersionBody): Promise<Accepted> {
  const ev = await load(ctx, id);
  checkVersion(ev.version, b.expectedVersion);
  if (b.makeCurrent) {
    const holds = await irepo.listActiveHolds(ctx.tenantId, ev.caseId, ev.id);
    domain("EVIDENCE_LEGAL_HOLD", 409, () => assertNoActiveHold("supersede_original", ev.id, holds));
  }
  await publish(ctx, COMMANDS.addEvidenceVersion, mid(ctx, "evidence-version", id, b.kind, b.contentHash.toLowerCase(), b.expectedVersion), { evidenceId: id, ...b });
  return { accepted: true, evidenceId: id };
}

export async function seal(ctx: RequestContext, id: string, b: v.SealBody): Promise<Accepted> {
  const ev = await load(ctx, id);
  if (ev.classification !== "sealed") {
    checkVersion(ev.version, b.expectedVersion);
    domain("EVIDENCE_INVALID_CLASSIFICATION", 422, () => assertSealable(ev.classification));
  }
  await publish(ctx, COMMANDS.sealEvidence, mid(ctx, "evidence-seal", id, b.expectedVersion), { evidenceId: id, ...b });
  return { accepted: true, evidenceId: id };
}
export async function unseal(ctx: RequestContext, id: string, b: v.SealBody): Promise<Accepted> {
  const ev = await load(ctx, id);
  checkVersion(ev.version, b.expectedVersion);
  domain("EVIDENCE_INVALID_CLASSIFICATION", 422, () => assertUnsealable(ev.classification));
  await publish(ctx, COMMANDS.unsealEvidence, mid(ctx, "evidence-unseal", id, b.expectedVersion), { evidenceId: id, ...b });
  return { accepted: true, evidenceId: id };
}
export async function classify(ctx: RequestContext, id: string, b: v.ClassifyBody): Promise<Accepted> {
  const ev = await load(ctx, id);
  if (ev.classification !== b.classification) {
    // Downgrading to a LESS restrictive class needs the same (bench) authority as unseal; fail closed.
    if (!canChangeClassification(ctx.roles, ev.classification, b.classification)) {
      throw new HttpError(403, "FORBIDDEN", "Lowering an exhibit's classification requires bench authority (judge / super_admin)");
    }
    checkVersion(ev.version, b.expectedVersion);
    domain("EVIDENCE_INVALID_CLASSIFICATION", 422, () => assertClassificationChange(ev.classification, b.classification as Classification));
  }
  await publish(ctx, COMMANDS.classifyEvidence, mid(ctx, "evidence-classify", id, b.classification, b.expectedVersion), { evidenceId: id, ...b });
  return { accepted: true, evidenceId: id };
}

export async function signDsc(ctx: RequestContext, id: string, b: v.DscBody): Promise<Accepted> {
  const ev = await load(ctx, id);
  const r = verifyEvidenceDsc({ id: ev.id, caseId: ev.caseId, contentHash: ev.contentHash, storageRef: ev.storageRef, currentVersionNo: ev.currentVersionNo }, b.dscSignature);
  if (!r.accepted) {
    throw new HttpError(422, "DSC_VERIFICATION_FAILED", "The Digital Signature Certificate could not be verified for this evidence.", {
      issues: r.issues, signatureChecked: r.signatureChecked, signatureValid: r.signatureValid, chainTrusted: r.chainTrusted,
    });
  }
  await publish(ctx, COMMANDS.signEvidenceDsc, mid(ctx, "evidence-dsc", id, ev.currentVersionNo, sha(b.dscSignature)), { evidenceId: id, ...b });
  return { accepted: true, evidenceId: id };
}

/** §54 — disposal is refused (409 EVIDENCE_LEGAL_HOLD) while any active hold applies. */
export async function dispose(ctx: RequestContext, id: string, b: v.DisposeBody): Promise<Accepted> {
  const ev = await load(ctx, id, { allowDisposed: true });
  if (!ev.disposedAt) {
    const holds = await irepo.listActiveHolds(ctx.tenantId, ev.caseId, ev.id);
    domain("EVIDENCE_LEGAL_HOLD", 409, () => assertNoActiveHold("dispose", ev.id, holds));
    checkVersion(ev.version, b.expectedVersion);
  }
  await publish(ctx, COMMANDS.disposeEvidence, mid(ctx, "evidence-dispose", id, b.expectedVersion), { evidenceId: id, ...b });
  return { accepted: true, evidenceId: id };
}

/**
 * §41: audit an access/download/export. Published and AWAITED before any content is returned, so
 * an access that cannot be audited is refused (503) rather than going unrecorded (same fail-closed
 * stance as party identity reveal). Carries evidence ids only — never content.
 */
export async function recordAccess(
  ctx: RequestContext, surface: "list" | "detail" | "download" | "export", evidenceIds: string[], caseId?: string,
): Promise<void> {
  try {
    await publish(ctx, COMMANDS.recordEvidenceAccess, randomUUID(), { surface, evidenceIds, ...(caseId ? { caseId } : {}) });
  } catch {
    throw httpError("AUDIT_UNAVAILABLE", "Evidence cannot be shown while the audit trail is unavailable");
  }
}
