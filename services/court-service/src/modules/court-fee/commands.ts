import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { httpError, ERROR_CODES, type ErrorCode } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import { getCaseById } from "../case-registry/repo.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  parsePaise, istDateOf, assertScheduleShape, windowsOverlap, sameScope, deriveScheduleId, deriveAssessmentId,
  derivePaymentId, deriveAdjustmentId, assertPayable, assertRefundable, applyReduction, assertDeciderNotRequester,
  assertAdjustmentTransition, type Money,
} from "./domain.js";
import {
  createScheduleBody, amendScheduleBody, assessBody, recordPaymentBody, reconcileBody, requestAdjustmentBody, decideAdjustmentBody,
  type CreateScheduleBody, type AmendScheduleBody, type AssessBody, type RecordPaymentBody, type ReconcileBody,
  type RequestAdjustmentBody, type DecideAdjustmentBody, type ComputeQuery,
} from "./validators.js";
import type { FeeAssessmentRow, FeeScheduleRow } from "./schema.js";

async function publish(ctx: RequestContext, topic: string, messageId: string, payload: Record<string, unknown>): Promise<void> {
  await queue.publish(topic, {
    messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { ...payload, tenantId: ctx.tenantId },
  });
}
const mid = (ctx: RequestContext, key: string): string => deterministicId(COURT_NAMESPACE, `${ctx.tenantId}:${key}`);

/** Domain guards throw `Error("CODE: message")`; surface a known CODE as its HTTP error. */
function domain<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (e instanceof Error) {
      const m = /^([A-Z_]+): /.exec(e.message);
      if (m && m[1] && m[1] in ERROR_CODES) throw httpError(m[1] as ErrorCode, e.message.slice(m[0].length));
    }
    throw e;
  }
}
async function adomain<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { return domain(() => { throw e; }); }
}
function checkVersion(current: { version: number }, expected: number): void {
  if (current.version !== expected) throw httpError("FEE_VERSION_CONFLICT", `Expected version ${expected}, found ${current.version}`);
}
const moneyOf = (a: FeeAssessmentRow): Money => ({
  grossMinor: a.grossMinor, exemptionMinor: a.exemptionMinor, waiverMinor: a.waiverMinor, paidMinor: a.paidMinor, refundedMinor: a.refundedMinor,
});
async function loadAssessment(ctx: RequestContext, id: string): Promise<FeeAssessmentRow> {
  const a = await repo.getAssessment(ctx.tenantId, id);
  if (!a) throw httpError("FEE_NOT_FOUND", `Fee assessment not found: ${id}`);
  return a;
}

// ─── Schedule ───────────────────────────────────────────────────────────────────

function assertNoOverlap(cand: { id: string; feeType: string; caseType: string | null; courtId: string | null; action: string | null; effectiveFrom: string; effectiveTo: string | null; active: boolean }, existing: FeeScheduleRow[]): void {
  if (!cand.active) return;
  for (const o of existing) {
    if (o.id === cand.id || !o.active || !sameScope(o, cand)) continue;
    if (windowsOverlap(cand.effectiveFrom, cand.effectiveTo, o.effectiveFrom, o.effectiveTo)) {
      throw httpError("FEE_SCHEDULE_OVERLAP", `An active schedule for the same scope already covers ${o.effectiveFrom}..${o.effectiveTo ?? "open"}`);
    }
  }
}

export async function createSchedule(ctx: RequestContext, input: CreateScheduleBody) {
  const b = createScheduleBody.parse(input);
  const norm = {
    feeType: b.feeType, caseType: b.caseType ?? null, courtId: b.courtId ?? null, action: b.action ?? null,
    calcMethod: b.calcMethod, baseMinor: parsePaise(b.baseMinor), unitMinor: parsePaise(b.unitMinor), rateBps: b.rateBps,
    minMinor: parsePaise(b.minMinor), maxMinor: b.maxMinor === undefined ? null : parsePaise(b.maxMinor),
    effectiveFrom: b.effectiveFrom, effectiveTo: b.effectiveTo ?? null,
  };
  domain(() => assertScheduleShape(norm));
  const id = deriveScheduleId(ctx.tenantId, norm);
  const existing = await repo.listSchedules(ctx.tenantId, { feeType: b.feeType });
  if (!existing.some((e) => e.id === id)) assertNoOverlap({ id, ...norm, active: true }, existing);
  await publish(ctx, COMMANDS.createFeeSchedule, id, {
    id, feeType: b.feeType, caseType: norm.caseType, courtId: norm.courtId, action: norm.action, label: b.label,
    calcMethod: b.calcMethod, baseMinor: b.baseMinor, unitMinor: b.unitMinor, rateBps: b.rateBps, minMinor: b.minMinor,
    maxMinor: b.maxMinor ?? null, effectiveFrom: b.effectiveFrom, effectiveTo: norm.effectiveTo,
  });
  return { accepted: true as const, scheduleId: id };
}

export async function amendSchedule(ctx: RequestContext, id: string, input: AmendScheduleBody) {
  const b = amendScheduleBody.parse(input);
  const cur = await repo.getSchedule(ctx.tenantId, id);
  if (!cur) throw httpError("FEE_NOT_FOUND", `Fee schedule not found: ${id}`);
  checkVersion(cur, b.expectedVersion);
  const next = {
    calcMethod: b.calcMethod ?? cur.calcMethod,
    baseMinor: b.baseMinor === undefined ? cur.baseMinor : parsePaise(b.baseMinor),
    unitMinor: b.unitMinor === undefined ? cur.unitMinor : parsePaise(b.unitMinor),
    rateBps: b.rateBps ?? cur.rateBps,
    minMinor: b.minMinor === undefined ? cur.minMinor : parsePaise(b.minMinor),
    maxMinor: b.maxMinor === undefined ? cur.maxMinor : b.maxMinor === null ? null : parsePaise(b.maxMinor),
    effectiveFrom: cur.effectiveFrom,
    effectiveTo: b.effectiveTo === undefined ? cur.effectiveTo : b.effectiveTo,
  };
  domain(() => assertScheduleShape(next));
  const active = b.active ?? cur.active;
  const existing = await repo.listSchedules(ctx.tenantId, { feeType: cur.feeType });
  assertNoOverlap({ ...cur, ...next, active }, existing);
  await publish(ctx, COMMANDS.amendFeeSchedule, mid(ctx, `fee-schedule-amend:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, scheduleId: id };
}

// ─── Compute / assess ───────────────────────────────────────────────────────────

/** Resolve case-derived defaults (caseType / courtId) for a fee context. */
async function contextFor(ctx: RequestContext, q: { caseId?: string | undefined; caseType?: string | undefined; courtId?: string | undefined }) {
  let caseType = q.caseType ?? null; let courtId = q.courtId ?? null;
  if (q.caseId) {
    const c = await getCaseById(ctx.tenantId, q.caseId);
    if (!c) throw httpError("CASE_NOT_FOUND", `Case not found: ${q.caseId}`);
    caseType = caseType ?? (c.caseType ?? null); courtId = courtId ?? (c.courtId ?? null);
  }
  return { caseType, courtId };
}

export async function computeFeePreview(ctx: RequestContext, q: ComputeQuery & { caseId?: string | undefined }) {
  const { caseType, courtId } = await contextFor(ctx, q);
  const asOf = q.asOf ?? istDateOf(new Date());
  const claim = q.claimValueMinor === undefined ? null : parsePaise(q.claimValueMinor);
  const r = await adomain(() => scopedRead((tx) => service.resolveFeeTx(tx, ctx.tenantId,
    { feeType: q.feeType, caseType, courtId, action: q.action ?? null, asOf }, { quantity: q.quantity, claimValueMinor: claim })));
  if (!r) throw httpError("FEE_SCHEDULE_NOT_FOUND", `No active ${q.feeType} fee schedule applies on ${asOf}`);
  return { asOf, caseType, courtId, action: q.action ?? null, scheduleId: r.schedule.id, breakdown: r.breakdown };
}

export async function assess(ctx: RequestContext, input: AssessBody) {
  const b = assessBody.parse(input);
  const asOf = b.asOf ?? istDateOf(new Date());
  // Server-authoritative: pre-resolve so a missing/invalid schedule is an honest 422; the consumer recomputes.
  const pre = await computeFeePreview(ctx, { ...b, asOf });
  const { caseType, courtId } = pre;
  const id = b.refId ? deriveAssessmentId(ctx.tenantId, b.refType, b.refId, b.feeType, b.action ?? null) : randomUUID();
  if (b.refId) {
    // The id is keyed on (refType, refId, feeType, action) only: an existing assessment is never
    // recomputed. Return what is STORED, or 409 if the caller is asking for different inputs.
    const cur = await repo.getAssessment(ctx.tenantId, id);
    if (cur) {
      const claim = b.claimValueMinor === undefined ? null : parsePaise(b.claimValueMinor);
      if (cur.quantity !== b.quantity || cur.claimValueMinor !== claim) {
        throw httpError("FEE_ASSESSMENT_EXISTS", "An assessment for this filing/action already exists with different quantity/claim value; it is not recomputed");
      }
      return { accepted: true as const, assessmentId: id, grossMinor: cur.grossMinor.toString() };
    }
  }
  await publish(ctx, COMMANDS.assessFee, id, {
    id, caseId: b.caseId ?? null, refType: b.refType, refId: b.refId ?? null, feeType: b.feeType, caseType, courtId,
    action: b.action ?? null, quantity: b.quantity, claimValueMinor: b.claimValueMinor ?? null, asOf,
  });
  return { accepted: true as const, assessmentId: id, grossMinor: pre.breakdown.totalMinor.toString() };
}

// ─── Payment / reconciliation ───────────────────────────────────────────────────

export async function recordPayment(ctx: RequestContext, assessmentId: string, input: RecordPaymentBody) {
  const b = recordPaymentBody.parse(input);
  const a = await loadAssessment(ctx, assessmentId);
  const paymentId = derivePaymentId(ctx.tenantId, assessmentId, b.paymentRef);
  if (!(await repo.getPayment(ctx.tenantId, paymentId))) domain(() => assertPayable(moneyOf(a), parsePaise(b.amountMinor)));
  await publish(ctx, COMMANDS.recordFeePayment, paymentId, {
    paymentId, assessmentId, amountMinor: b.amountMinor, mode: b.mode, paymentRef: b.paymentRef,
    treasuryRef: b.treasuryRef ?? null, paidAt: new Date().toISOString(),
  });
  return { accepted: true as const, paymentId };
}

export async function reconcilePayment(ctx: RequestContext, paymentId: string, input: ReconcileBody) {
  const b = reconcileBody.parse(input);
  const p = await repo.getPayment(ctx.tenantId, paymentId);
  if (!p) throw httpError("FEE_NOT_FOUND", `Fee payment not found: ${paymentId}`);
  checkVersion(p, b.expectedVersion);
  await publish(ctx, COMMANDS.reconcileFeePayment, mid(ctx, `fee-reconcile:${paymentId}:${b.expectedVersion}`), { paymentId, ...b });
  return { accepted: true as const, paymentId };
}

// ─── Exemption / waiver / refund (maker-checker) ────────────────────────────────

export async function requestAdjustment(ctx: RequestContext, assessmentId: string, input: RequestAdjustmentBody) {
  const b = requestAdjustmentBody.parse(input);
  const a = await loadAssessment(ctx, assessmentId);
  if (b.kind === "refund") {
    const p = await repo.getPayment(ctx.tenantId, b.paymentId!);
    if (!p || p.assessmentId !== assessmentId) throw httpError("FEE_NOT_FOUND", `Fee payment not found on this assessment: ${b.paymentId}`);
    domain(() => assertRefundable(p, parsePaise(b.amountMinor)));
  } else {
    domain(() => applyReduction(moneyOf(a), b.kind as "exemption" | "waiver", b.amountMinor === undefined ? null : parsePaise(b.amountMinor)));
  }
  const id = deriveAdjustmentId(ctx.tenantId, assessmentId, b.kind, b.paymentId ?? null, `${ctx.actorId}:${b.basis}:${b.amountMinor ?? "full"}:${a.version}`);
  await publish(ctx, COMMANDS.requestFeeAdjustment, id, {
    id, assessmentId, kind: b.kind, basis: b.basis, reason: b.reason, amountMinor: b.amountMinor ?? null, paymentId: b.paymentId ?? null,
  });
  return { accepted: true as const, adjustmentId: id };
}

export async function decideAdjustment(ctx: RequestContext, id: string, input: DecideAdjustmentBody) {
  const b = decideAdjustmentBody.parse(input);
  const adj = await repo.getAdjustment(ctx.tenantId, id);
  if (!adj) throw httpError("FEE_NOT_FOUND", `Fee adjustment not found: ${id}`);
  // Maker-checker runs UNCONDITIONALLY (even on an already-decided retry).
  domain(() => assertDeciderNotRequester(adj.requestedBy, ctx.actorId));
  if (adj.status !== b.decision) {
    checkVersion(adj, b.expectedVersion);
    domain(() => assertAdjustmentTransition(adj.status, b.decision));
  }
  await publish(ctx, COMMANDS.decideFeeAdjustment, mid(ctx, `fee-adj-decide:${id}:${b.decision}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, adjustmentId: id };
}
