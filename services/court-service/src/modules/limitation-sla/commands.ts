import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { scopedRead } from "../../shared/db.js";
import { COMMANDS } from "../../topics.js";
import { httpError, HttpError, assertVersionAndTransition } from "../../shared/context.js";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  APPEAL_TYPE_TRIGGER, deriveClockId, deriveCondonationId, assertCondonationChecker, assertCondonationTransition,
  validateCondonationRequest, assertValidExtension, isReservedOpen, type CondonationStatus, type LimitationTriggerKind,
} from "./domain.js";
import {
  computeLimitationBody, fileCondonationBody, decideCondonationBody, slaTransitionBody, extendReservedBody, sweepBody,
  type ComputeLimitationBody, type FileCondonationBody, type DecideCondonationBody, type SlaTransitionBody,
  type ExtendReservedBody, type SweepBody,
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
function domainToHttp(e: unknown, fallbackCode = "LIMITATION_NOT_APPLICABLE"): HttpError {
  const msg = (e as Error).message ?? String(e);
  const code = /^([A-Z_]+):/.exec(msg)?.[1] ?? fallbackCode;
  const status = code === "MAKER_CHECKER_VIOLATION" ? 403 : 422;
  return new HttpError(status, code, msg);
}

/** Map an appeal_type to its limitation trigger kind. */
export function triggerKindForAppealType(appealType: string): LimitationTriggerKind {
  return APPEAL_TYPE_TRIGGER[appealType] ?? "appeal_order_date";
}

/** Compute/refresh a case's limitation clock (§9.4). */
export async function computeLimitation(ctx: RequestContext, caseId: string, input: ComputeLimitationBody) {
  const body = computeLimitationBody.parse(input);
  const pre = await scopedRead(async (tx) => {
    const c = await repo.getCaseCore(tx, ctx.tenantId, caseId);
    if (!c) throw httpError("CASE_NOT_FOUND", `Case not found: ${caseId}`);
    const rule = await service.loadLimitationRule(tx, ctx.tenantId, c.caseType, body.triggerKind);
    const triggerDate = body.triggerDate ?? await repo.getLatestOrderDate(tx, ctx.tenantId, caseId);
    return { rule, triggerDate };
  });
  if (!pre.rule) throw httpError("LIMITATION_NOT_APPLICABLE", `No limitation period is configured for ${body.triggerKind}`);
  if (!pre.triggerDate) throw httpError("LIMITATION_NOT_APPLICABLE", "No trigger date supplied and the case has no issued order to time from");
  const clockId = deriveClockId(ctx.tenantId, caseId, body.triggerKind);
  await publish(ctx, COMMANDS.computeLimitation, {
    messageId: mid(ctx, `limcompute:${clockId}:${pre.triggerDate}:${pre.rule.periodDays}`),
    payload: { caseId, clockId, triggerKind: body.triggerKind, triggerDate: pre.triggerDate },
  });
  return { accepted: true as const, clockId, triggerDate: pre.triggerDate, periodDays: pre.rule.periodDays };
}

/** File an application to condone delay against a clock (§25.1). */
export async function fileCondonation(ctx: RequestContext, clockId: string, input: FileCondonationBody) {
  const body = fileCondonationBody.parse(input);
  const pre = await scopedRead(async (tx) => {
    const clock = await repo.getClockById(tx, ctx.tenantId, clockId);
    if (!clock) return null;
    const c = await repo.getCaseCore(tx, ctx.tenantId, clock.caseId);
    const rule = await service.loadLimitationRule(tx, ctx.tenantId, c?.caseType ?? null, clock.triggerKind as LimitationTriggerKind);
    const existing = await repo.listCondonationsByCaseTx(tx, ctx.tenantId, clock.caseId);
    return { clock, rule, seq: existing.filter((x) => x.clockId === clockId).length };
  });
  if (!pre) throw httpError("LIMITATION_NOT_FOUND", `Limitation clock not found: ${clockId}`);
  if (pre.clock.status === "waived") throw httpError("LIMITATION_NOT_APPLICABLE", "Limitation has already been waived");
  if (!pre.rule) throw httpError("LIMITATION_NOT_CONDONABLE", "No active limitation rule for this clock");
  try { validateCondonationRequest(pre.rule, body.daysSought); } catch (e) { throw domainToHttp(e); }

  const condonationId = deriveCondonationId(ctx.tenantId, clockId, ctx.actorId, body.daysSought, pre.seq);
  await publish(ctx, COMMANDS.fileCondonation, {
    messageId: condonationId,
    payload: { condonationId, clockId, caseId: pre.clock.caseId, appealId: pre.clock.appealId ?? null, ...body },
  });
  return { accepted: true as const, condonationId };
}

/** Decide a condonation. MAKER-CHECKER is enforced unconditionally here AND in the consumer. */
export async function decideCondonation(ctx: RequestContext, condonationId: string, input: DecideCondonationBody) {
  const body = decideCondonationBody.parse(input);
  const current = await repo.getCondonation(ctx.tenantId, condonationId);
  if (!current) throw httpError("CONDONATION_NOT_FOUND", `Condonation not found: ${condonationId}`);
  try { assertCondonationChecker(current.requestedBy, ctx.actorId); } catch (e) { throw httpError("MAKER_CHECKER_VIOLATION", (e as Error).message); }
  assertVersionAndTransition(current, body.expectedVersion, body.decision as CondonationStatus, assertCondonationTransition, {
    versionConflict: "CONDONATION_VERSION_CONFLICT", invalidTransition: "CONDONATION_INVALID_TRANSITION",
  });
  await publish(ctx, COMMANDS.decideCondonation, {
    messageId: mid(ctx, `condonation-decide:${condonationId}:${body.decision}:${body.expectedVersion}`),
    payload: { condonationId, ...body },
  });
  return { accepted: true as const, condonationId };
}

/** Manually pause/resume a case's disposal SLA. */
export async function transitionSlaManually(ctx: RequestContext, caseId: string, input: SlaTransitionBody, asOf: string) {
  const body = slaTransitionBody.parse(input);
  const row = await scopedRead((tx) => repo.getSlaByCaseKind(tx, ctx.tenantId, caseId, service.DISPOSAL_SLA));
  if (!row) throw httpError("LIMITATION_NOT_FOUND", `No disposal SLA tracked for case ${caseId}`);
  const needed = body.action === "pause" ? "running" : "paused";
  if (row.status !== needed) {
    throw new HttpError(422, "SLA_INVALID_TRANSITION", `cannot ${body.action} an SLA that is '${row.status}'`);
  }
  await publish(ctx, COMMANDS.transitionSla, {
    // SLA row version makes each distinct pause/resume cycle a distinct message.
    messageId: mid(ctx, `sla-${body.action}:${row.id}:${row.version}`),
    payload: { caseId, action: body.action, reason: body.reason ?? null, on: asOf },
  });
  return { accepted: true as const, slaId: row.id };
}

/** Extend a reserved order's expected pronouncement date. */
export async function extendReservedOrder(ctx: RequestContext, reservedId: string, input: ExtendReservedBody) {
  const body = extendReservedBody.parse(input);
  const current = await repo.getReserved(ctx.tenantId, reservedId);
  if (!current) throw httpError("RESERVED_ORDER_NOT_FOUND", `Reserved order not found: ${reservedId}`);
  if (!isReservedOpen(current.status)) throw httpError("RESERVED_ORDER_INVALID_TRANSITION", `reserved order is '${current.status}'`);
  if (current.version !== body.expectedVersion) {
    throw httpError("RESERVED_ORDER_VERSION_CONFLICT", `Expected version ${body.expectedVersion}, found ${current.version}`);
  }
  try { assertValidExtension(current.expectedPronouncementDate, body.newExpectedDate); } catch (e) { throw domainToHttp(e); }
  await publish(ctx, COMMANDS.extendReservedOrder, {
    messageId: mid(ctx, `reserved-extend:${reservedId}:${body.expectedVersion}`),
    payload: { reservedOrderId: reservedId, caseId: current.caseId, ...body },
  });
  return { accepted: true as const, reservedOrderId: reservedId };
}

/** Request a sweep (expiry / breach / overdue detection) as of `asOf`. */
export async function requestSweep(ctx: RequestContext, input: SweepBody, asOfDefault: string) {
  const body = sweepBody.parse(input);
  const asOf = body.asOf ?? asOfDefault;
  await publish(ctx, COMMANDS.sweepLimitationSla, {
    messageId: mid(ctx, `limsla-sweep:${asOf}:${body.expiryWarningDays ?? "d"}`),
    payload: { asOf, expiryWarningDays: body.expiryWarningDays ?? null },
  });
  return { accepted: true as const, asOf };
}

/**
 * Appeal-filing limitation gate (§25.1), consumed by appeal/commands.ts. Throws a 422
 * LIMITATION_BARRED (with the due date/delay in `details`) when the appeal is time-barred
 * and no approved condonation/waiver covers it; otherwise returns the assessment.
 */
export async function assertAppealWithinLimitation(
  ctx: RequestContext, input: { originalCaseId: string; appealType: string; filedOn: string },
): Promise<service.LimitationAssessment> {
  const a = await scopedRead((tx) => service.assessAppealLimitation(tx, {
    tenantId: ctx.tenantId, originalCaseId: input.originalCaseId, appealType: input.appealType, filedOn: input.filedOn,
  }));
  if (a.applicable && a.barred) {
    throw new HttpError(422, "LIMITATION_BARRED", service.limitationBarredMessage(a).replace(/^LIMITATION_BARRED: /, ""), {
      triggerKind: a.triggerKind, triggerDate: a.triggerDate, dueDate: a.dueDate, delayDays: a.delayDays,
      condonable: a.condonable, clockId: a.clockId,
    });
  }
  return a;
}
