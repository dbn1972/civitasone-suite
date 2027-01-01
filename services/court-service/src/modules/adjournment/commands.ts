import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { scopedRead } from "../../shared/db.js";
import { COMMANDS } from "../../topics.js";
import { httpError, HttpError, assertVersionAndTransition } from "../../shared/context.js";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import { assertCaseOpenForHearing } from "../hearing/domain.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  defaultAttribution, assertRequesterKindAllowed, assertHearingAdjournable, assertAdjournmentTransition,
  assertAdjournmentChecker, assertNextDateValid, assertCostAllowed, deriveAdjournmentId,
  type AdjournmentStatus,
} from "./domain.js";
import {
  requestAdjournmentBody, amendAdjournmentBody, decideAdjournmentBody,
  type RequestAdjournmentBody, type AmendAdjournmentBody, type DecideAdjournmentBody,
} from "./validators.js";

type Envelope = { messageId: string; payload: Record<string, unknown> };

async function publish(ctx: RequestContext, topic: string, env: Envelope): Promise<void> {
  await queue.publish(topic, {
    messageId: env.messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { ...env.payload, tenantId: ctx.tenantId },
  });
}

const mid = (ctx: RequestContext, key: string): string => deterministicId(COURT_NAMESPACE, `${ctx.tenantId}:${key}`);

/** Map a domain Error("CODE: msg") to an honest 4xx instead of a 202 that later dead-letters. */
function domainToHttp(e: unknown): HttpError {
  const msg = (e as Error).message ?? String(e);
  const code = /^([A-Z_]+):/.exec(msg)?.[1] ?? "ADJOURNMENT_INVALID";
  const status = code === "MAKER_CHECKER_VIOLATION" ? 403 : 422;
  return new HttpError(status, code, msg);
}

/**
 * Record an adjournment request against a hearing (§20). The synchronous pre-check mirrors the
 * consumer's checks so an impossible request is an immediate 4xx, not a 202 that dead-letters.
 * The case is derived from the hearing row — never from anything the client asserts.
 */
export async function requestAdjournment(ctx: RequestContext, hearingId: string, input: RequestAdjournmentBody, requestDate: string) {
  const body = requestAdjournmentBody.parse(input);
  const pre = await scopedRead(async (tx) => {
    const hearing = await repo.getHearingRefTx(tx, ctx.tenantId, hearingId);
    if (!hearing) return null;
    const c = await repo.getCaseRefTx(tx, ctx.tenantId, hearing.caseId);
    const allowed = await service.loadAllowedRequesterKinds(tx, ctx.tenantId);
    return {
      hearing, caseStatus: c?.status ?? null, allowed,
      open: await repo.hasOpenForHearingTx(tx, ctx.tenantId, hearingId),
      seq: await repo.countByHearingTx(tx, ctx.tenantId, hearingId),
      previousApproved: await repo.countApprovedByCaseTx(tx, ctx.tenantId, hearing.caseId),
    };
  });
  if (!pre) throw httpError("HEARING_NOT_FOUND", `Hearing not found: ${hearingId}`);
  try {
    if (pre.caseStatus) assertCaseOpenForHearing(pre.hearing.caseId, pre.caseStatus);
    assertHearingAdjournable(pre.hearing.status);
    assertRequesterKindAllowed(body.requestedByKind, pre.allowed);
  } catch (e) {
    const m = (e as Error).message;
    if (m.startsWith("HEARING_INVALID_TRANSITION")) throw httpError("HEARING_INVALID_TRANSITION", m);
    throw domainToHttp(e);
  }
  if (pre.open) throw httpError("ADJOURNMENT_DUPLICATE_OPEN", `An adjournment request is already awaiting a decision for hearing ${hearingId}`);

  const adjournmentId = deriveAdjournmentId(ctx.tenantId, hearingId, pre.seq);
  await publish(ctx, COMMANDS.requestAdjournment, {
    messageId: adjournmentId,
    payload: {
      adjournmentId, hearingId, caseId: pre.hearing.caseId, requestDate,
      hearingDate: service.hearingDateOf(pre.hearing.scheduledDate),
      previousAdjournmentCount: pre.previousApproved,
      requestedByKind: body.requestedByKind, requestingPartyId: body.requestingPartyId ?? null,
      reason: body.reason, supportingDocRef: body.supportingDocRef ?? null,
      delayAttribution: body.delayAttribution ?? defaultAttribution(body.requestedByKind),
    },
  });
  return { accepted: true as const, adjournmentId, caseId: pre.hearing.caseId };
}

/** Amend an undecided request (reason / supporting document / attribution). */
export async function amendAdjournment(ctx: RequestContext, id: string, input: AmendAdjournmentBody) {
  const body = amendAdjournmentBody.parse(input);
  const current = await repo.getAdjournment(ctx.tenantId, id);
  if (!current) throw httpError("ADJOURNMENT_NOT_FOUND", `Adjournment not found: ${id}`);
  if (current.status !== "requested") {
    throw httpError("ADJOURNMENT_INVALID_TRANSITION", `a '${current.status}' adjournment can no longer be amended`);
  }
  if (current.version !== body.expectedVersion) {
    throw httpError("ADJOURNMENT_VERSION_CONFLICT", `Expected version ${body.expectedVersion}, found ${current.version}`);
  }
  await publish(ctx, COMMANDS.amendAdjournment, {
    messageId: mid(ctx, `adjournment-amend:${id}:${body.expectedVersion}`),
    payload: { adjournmentId: id, ...body },
  });
  return { accepted: true as const, adjournmentId: id };
}

/** Decide a request. MAKER-CHECKER is enforced unconditionally here AND in the consumer. */
export async function decideAdjournment(ctx: RequestContext, id: string, input: DecideAdjournmentBody, asOf: string) {
  const body = decideAdjournmentBody.parse(input);
  const current = await repo.getAdjournment(ctx.tenantId, id);
  if (!current) throw httpError("ADJOURNMENT_NOT_FOUND", `Adjournment not found: ${id}`);
  try { assertAdjournmentChecker(current.requestedByActor, current.status === "requested" ? current.updatedBy : null, ctx.actorId) /* once decided, updatedBy is the decider — an idempotent retry must not trip */; } catch (e) { throw httpError("MAKER_CHECKER_VIOLATION", (e as Error).message); }
  assertVersionAndTransition(current, body.expectedVersion, body.decision as AdjournmentStatus, assertAdjournmentTransition, {
    versionConflict: "ADJOURNMENT_VERSION_CONFLICT", invalidTransition: "ADJOURNMENT_INVALID_TRANSITION",
  });
  try {
    assertCostAllowed(body.decision, BigInt(body.costImposedMinor ?? "0"));
    if (body.decision === "approved") assertNextDateValid(body.nextHearingDate!, current.requestDate);
  } catch (e) { throw domainToHttp(e); }
  await publish(ctx, COMMANDS.decideAdjournment, {
    messageId: mid(ctx, `adjournment-decide:${id}:${body.decision}:${body.expectedVersion}`),
    payload: { adjournmentId: id, ...body, asOf },
  });
  return { accepted: true as const, adjournmentId: id };
}
