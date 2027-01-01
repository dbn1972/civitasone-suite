/**
 * limitation-sla service — the transactional building blocks other modules call INSIDE
 * their own consumer transaction (so a limitation/SLA/reserved side effect commits or rolls
 * back atomically with the business write, and its outbox events ride the same tx):
 *
 *   - assessLimitation()        → consumed by scrutiny (flag time-barred filing) and appeal
 *                                 filing (reject unless condoned).
 *   - startDisposalSla()        → consumed by case-registry at registration (replaces the raw
 *                                 target_disposal_date derivation).
 *   - applyCaseStatusChange()   → consumed by case-lifecycle (SLA pause/resume/complete +
 *                                 reserved-order open/close).
 *   - pronounceReservedForCase()→ consumed by order-issuance (an issued order pronounces the
 *                                 reservation).
 *
 * All durations come from config-registry (§47); the wall clock is injected by callers.
 */
import { versionedUpdate, enqueue } from "../../shared/outbox.js";
import { EVENTS } from "../../topics.js";
import * as configRepo from "../config-registry/repo.js";
import { resolveDisposalDays, DEFAULT_DISPOSAL_DAYS } from "../case-registry/domain.js";
import * as repo from "./repo.js";
import { resolveWorkingCalendarTx } from "../working-calendar/service.js";
import * as scrutinyRepo from "../scrutiny/repo.js";
import { and, eq } from "drizzle-orm";
import { slaTracker, reservedOrder, limitationClock } from "./schema.js";
import {
  LIMITATION_NAMESPACE, RESERVED_LIMIT_NAMESPACE, SLA_NAMESPACE,
  limitationConfigKeys, reservedLimitConfigKeys, resolveLimitationRule, resolveReservedMaxDays, resolveSlaPauseStatuses,
  isTimeBarred, delayDays, newClock, newSla, slaStoredTarget, pauseSla, resumeSla, completeSla, slaActionForStatusChange,
  computeExpectedPronouncement, addDaysIso, deriveLimitationDefectId, APPEAL_TYPE_TRIGGER, deriveSlaId, deriveReservedId, diffDays, isReservedOpen,
  type LimitationRule, type LimitationTriggerKind, type ClockStatus, type SlaState,
} from "./domain.js";

export type Tx = repo.Writer;
export type EventCtx = { tenantId: string; actorId: string; correlationId: string };

/** Emit a domain event + (for critical actions) the audit-chain record, in the caller's tx. */
export async function emit(
  tx: Tx, ctx: EventCtx, topic: string, payload: Record<string, unknown>,
  auditAction?: { action: string; resourceType: string; resourceId: string },
): Promise<void> {
  await enqueue(tx as never, {
    topic, eventType: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, payload,
  });
  if (auditAction) {
    await enqueue(tx as never, {
      topic: "audit.event.record", eventType: "audit.event.record",
      tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId,
      payload: { service: "court", ...auditAction, outcome: "success" },
    });
  }
}

// ─── Config resolution ──────────────────────────────────────────────────────────

export async function loadLimitationRule(
  tx: Tx, tenantId: string, caseType: string | null, kind: LimitationTriggerKind,
): Promise<LimitationRule | null> {
  const values: unknown[] = [];
  for (const key of limitationConfigKeys(caseType, kind)) {
    values.push(await configRepo.getConfigValueOnTx(tx, tenantId, LIMITATION_NAMESPACE, key));
  }
  return resolveLimitationRule(values, kind);
}

export async function loadReservedMaxDays(tx: Tx, tenantId: string, caseType: string | null): Promise<number> {
  const values: unknown[] = [];
  for (const key of reservedLimitConfigKeys(caseType)) {
    values.push(await configRepo.getConfigValueOnTx(tx, tenantId, RESERVED_LIMIT_NAMESPACE, key));
  }
  return resolveReservedMaxDays(values);
}

// ─── Limitation assessment ──────────────────────────────────────────────────────

export type LimitationAssessment = {
  applicable: boolean;
  barred: boolean;
  triggerKind: LimitationTriggerKind;
  triggerDate: string | null;
  dueDate: string | null;
  clockId: string | null;
  clockStatus: ClockStatus | null;
  source: "clock" | "derived" | "none";
  delayDays: number;
  condonable: boolean;
  maxCondonationDays: number | null;
};

const NONE = (kind: LimitationTriggerKind): LimitationAssessment => ({
  applicable: false, barred: false, triggerKind: kind, triggerDate: null, dueDate: null, clockId: null,
  clockStatus: null, source: "none", delayDays: 0, condonable: false, maxCondonationDays: null,
});

/**
 * checkLimitation — is a filing made on `filedOn` against `caseId` time-barred under the
 * `triggerKind` rule? Uses the persisted clock when one exists (so an approved condonation/
 * waiver is honoured); otherwise derives the trigger (latest order date) and the period from
 * config. No rule / no trigger date ⇒ not applicable (never blocks).
 */
export async function assessLimitation(
  tx: Tx,
  input: { tenantId: string; caseId: string; triggerKind: LimitationTriggerKind; filedOn: string },
): Promise<LimitationAssessment> {
  const c = await repo.getCaseCore(tx, input.tenantId, input.caseId);
  if (!c) return NONE(input.triggerKind);
  const rule = await loadLimitationRule(tx, input.tenantId, c.caseType, input.triggerKind);
  const clock = await repo.getClockByCaseKind(tx, input.tenantId, input.caseId, input.triggerKind);

  if (clock) {
    const state = { dueDate: clock.dueDate, status: clock.status as ClockStatus };
    return {
      applicable: true,
      barred: isTimeBarred(state, input.filedOn),
      triggerKind: input.triggerKind,
      triggerDate: clock.triggerDate,
      dueDate: clock.dueDate,
      clockId: clock.id,
      clockStatus: clock.status as ClockStatus,
      source: "clock",
      delayDays: delayDays(state, input.filedOn),
      condonable: rule?.condonable ?? false,
      maxCondonationDays: rule?.maxCondonationDays ?? null,
    };
  }
  if (!rule) return NONE(input.triggerKind);
  const triggerDate = input.triggerKind === "filing_cause_of_action"
    ? undefined
    : await repo.getLatestOrderDate(tx, input.tenantId, input.caseId);
  if (!triggerDate) return NONE(input.triggerKind);
  const derived = newClock(triggerDate, rule.periodDays, await resolveWorkingCalendarTx(tx, input.tenantId, c.courtId ?? null));
  return {
    applicable: true,
    barred: isTimeBarred(derived, input.filedOn),
    triggerKind: input.triggerKind,
    triggerDate,
    dueDate: derived.dueDate,
    clockId: null,
    clockStatus: derived.status,
    source: "derived",
    delayDays: delayDays(derived, input.filedOn),
    condonable: rule.condonable,
    maxCondonationDays: rule.maxCondonationDays,
  };
}

// ─── SLA ────────────────────────────────────────────────────────────────────────

export const DISPOSAL_SLA = "disposal";

export function slaRowToState(r: repo.SlaTrackerRow): SlaState {
  return {
    startedOn: r.startedOn, slaDays: r.slaDays, pausedTotalDays: r.pausedTotalDays,
    pausedSince: r.pausedSince, status: r.status as SlaState["status"], completedOn: r.completedOn,
  };
}

/**
 * Start the disposal SLA for a newly registered case. sla_days comes from the tenant's
 * `sla_timer` config (`disposalDays`, by case type; documented default otherwise). Returns the
 * target date the caller stores in the cases.target_disposal_date SUMMARY column, so the
 * summary column and the tracker agree from the first instant.
 */
export async function startDisposalSla(
  tx: Tx,
  input: { tenantId: string; caseId: string; caseType: string; filingDate: string; actorId: string | null },
): Promise<{ targetDate: string; slaDays: number }> {
  const cfg = await configRepo.getConfigValueOnTx(tx, input.tenantId, SLA_NAMESPACE, input.caseType);
  const slaDays = resolveDisposalDays(cfg, DEFAULT_DISPOSAL_DAYS);
  const state = newSla(input.filingDate, slaDays);
  const targetDate = slaStoredTarget(state);
  await repo.insertSla(tx, {
    id: deriveSlaId(input.tenantId, input.caseId, DISPOSAL_SLA),
    tenantId: input.tenantId, caseId: input.caseId, slaKind: DISPOSAL_SLA,
    startedOn: state.startedOn, slaDays, targetDate, status: "running",
    createdBy: input.actorId, updatedBy: input.actorId,
  });
  return { targetDate, slaDays };
}

/** Apply a pause/resume/complete to the case's disposal SLA row inside the caller's tx. */
export async function transitionSla(
  tx: Tx, ctx: EventCtx,
  input: { caseId: string; action: "pause" | "resume" | "complete"; on: string; reason?: string | null },
): Promise<{ changed: boolean; status?: string; targetDate?: string }> {
  const row = await repo.getSlaByCaseKind(tx, ctx.tenantId, input.caseId, DISPOSAL_SLA);
  if (!row) return { changed: false };
  const cur = slaRowToState(row);
  // Never move a date before the SLA start (a backdated filing).
  const on = diffDays(cur.startedOn, input.on) < 0 ? cur.startedOn : input.on;

  let next: SlaState;
  if (input.action === "pause") {
    if (cur.status !== "running") return { changed: false };
    next = pauseSla(cur, on);
  } else if (input.action === "resume") {
    if (cur.status !== "paused") return { changed: false };
    next = resumeSla(cur, on);
  } else {
    if (cur.status === "met" || cur.completedOn) return { changed: false };
    next = completeSla(cur, on);
  }
  const targetDate = slaStoredTarget(next);
  await versionedUpdate(tx as never, slaTracker, {
    id: row.id, tenantId: ctx.tenantId, expectedVersion: row.version,
    set: {
      status: next.status, pausedSince: next.pausedSince, pausedTotalDays: next.pausedTotalDays,
      targetDate, completedOn: next.completedOn ?? null,
      breachedOn: next.status === "breached" ? addDaysIso(targetDate, 1) : row.breachedOn,
      pauseReason: input.action === "pause" ? (input.reason ?? null) : row.pauseReason,
      updatedBy: ctx.actorId, updatedAt: new Date(),
    },
    entity: "sla_tracker",
  });
  await repo.setCaseTargetDisposal(tx, ctx.tenantId, input.caseId, targetDate);

  const base = { caseId: input.caseId, slaId: row.id, slaKind: DISPOSAL_SLA, targetDate };
  if (input.action === "pause") await emit(tx, ctx, EVENTS.slaPaused, { ...base, pausedSince: on, reason: input.reason ?? null });
  else if (input.action === "resume") await emit(tx, ctx, EVENTS.slaResumed, { ...base, resumedOn: on, pausedTotalDays: next.pausedTotalDays });
  else if (next.status === "breached" && cur.status !== "breached") {
    await emit(tx, ctx, EVENTS.slaBreached, { ...base, completedOn: on, late: true },
      { action: "sla_breached", resourceType: "court_sla", resourceId: row.id });
  }
  return { changed: true, status: next.status, targetDate };
}

// ─── Reserved orders ────────────────────────────────────────────────────────────

export async function openReservedOrder(
  tx: Tx, ctx: EventCtx, input: { caseId: string; caseType: string | null; reservedOn: string },
): Promise<void> {
  if (await repo.getOpenReservedByCase(tx, ctx.tenantId, input.caseId)) return; // already reserved
  const maxDays = await loadReservedMaxDays(tx, ctx.tenantId, input.caseType);
  const courtId = (await repo.getCaseCore(tx, ctx.tenantId, input.caseId))?.courtId ?? null;
  const expected = computeExpectedPronouncement(input.reservedOn, maxDays, await resolveWorkingCalendarTx(tx, ctx.tenantId, courtId));
  const id = deriveReservedId(ctx.tenantId, input.caseId, input.reservedOn);
  await repo.insertReserved(tx, {
    id, tenantId: ctx.tenantId, caseId: input.caseId, reservedOn: input.reservedOn, maxDays,
    originalExpectedDate: expected, expectedPronouncementDate: expected, status: "reserved",
    createdBy: ctx.actorId, updatedBy: ctx.actorId,
  });
  await emit(tx, ctx, EVENTS.orderReserved,
    { caseId: input.caseId, reservedOrderId: id, reservedOn: input.reservedOn, expectedPronouncementDate: expected, maxDays },
    { action: "order_reserved", resourceType: "court_reserved_order", resourceId: id });
}

/** Close the case's open reservation as pronounced (or cancelled when the case returns to hearing). */
export async function closeReservedOrder(
  tx: Tx, ctx: EventCtx,
  input: { caseId: string; outcome: "pronounced" | "cancelled"; on: string; orderId?: string | null },
): Promise<boolean> {
  const open = await repo.getOpenReservedByCase(tx, ctx.tenantId, input.caseId);
  if (!open || !isReservedOpen(open.status)) return false;
  await versionedUpdate(tx as never, reservedOrder, {
    id: open.id, tenantId: ctx.tenantId, expectedVersion: open.version,
    set: {
      status: input.outcome,
      pronouncedOn: input.outcome === "pronounced" ? input.on : null,
      orderId: input.orderId ?? open.orderId,
      updatedBy: ctx.actorId, updatedAt: new Date(),
    },
    entity: "reserved_order",
  });
  if (input.outcome === "pronounced") {
    await emit(tx, ctx, EVENTS.reservedOrderPronounced,
      { caseId: input.caseId, reservedOrderId: open.id, pronouncedOn: input.on, late: diffDays(open.expectedPronouncementDate, input.on) > 0 },
      { action: "reserved_order_pronounced", resourceType: "court_reserved_order", resourceId: open.id });
  }
  return true;
}

/** order-issuance hook: an issued order pronounces the case's open reservation. */
export async function pronounceReservedForCase(
  tx: Tx, ctx: EventCtx, input: { caseId: string; orderId: string; on: string },
): Promise<void> {
  await closeReservedOrder(tx, ctx, { caseId: input.caseId, outcome: "pronounced", on: input.on, orderId: input.orderId });
}

// ─── Case status change hook (case-lifecycle) ───────────────────────────────────

/**
 * Called from the case-lifecycle consumer right after a legal status transition, in the
 * same tx. `asOf` is the IST date of the transition (injected by the consumer boundary).
 */
export async function applyCaseStatusChange(
  tx: Tx, ctx: EventCtx,
  input: { caseId: string; from: string; to: string; asOf: string },
): Promise<void> {
  const c = await repo.getCaseCore(tx, ctx.tenantId, input.caseId);
  const caseType = c?.caseType ?? null;

  const slaCfg = caseType ? await configRepo.getConfigValueOnTx(tx, ctx.tenantId, SLA_NAMESPACE, caseType) : undefined;
  const action = slaActionForStatusChange(input.from, input.to, resolveSlaPauseStatuses(slaCfg));
  if (action !== "none") {
    await transitionSla(tx, ctx, { caseId: input.caseId, action, on: input.asOf, reason: `case_status:${input.to}` });
  }

  if (input.to === "reserved") {
    await openReservedOrder(tx, ctx, { caseId: input.caseId, caseType, reservedOn: input.asOf });
  } else if (input.from === "reserved") {
    await closeReservedOrder(tx, ctx, {
      caseId: input.caseId, outcome: input.to === "disposed" ? "pronounced" : "cancelled", on: input.asOf,
    });
  }
}

// ─── Scrutiny hook (§13) ────────────────────────────────────────────────────────

export const LIMITATION_DEFECT_CATEGORY = "limitation";

/**
 * Scrutiny consumer hook: when the case carries a `filing_cause_of_action` clock and the case's
 * filing date falls after its (possibly condoned) due date, raise a `limitation` defect
 * (major, deterministic id → idempotent) so the registry cannot clear a time-barred filing
 * unnoticed. Returns true when a defect was raised. No clock / in time / waived ⇒ no-op.
 */
export async function flagTimeBarredFiling(
  tx: Tx, ctx: EventCtx, input: { caseId: string; scrutinyId: string },
): Promise<boolean> {
  const c = await repo.getCaseCore(tx, ctx.tenantId, input.caseId);
  if (!c?.filingDate) return false;
  const a = await assessLimitation(tx, {
    tenantId: ctx.tenantId, caseId: input.caseId, triggerKind: "filing_cause_of_action", filedOn: c.filingDate,
  });
  if (!a.applicable || !a.barred) return false;
  const defectId = deriveLimitationDefectId(ctx.tenantId, input.caseId, "filing_cause_of_action");
  await scrutinyRepo.insertDefect(tx, {
    id: defectId, tenantId: ctx.tenantId, caseId: input.caseId, scrutinyId: input.scrutinyId,
    category: LIMITATION_DEFECT_CATEGORY, severity: "major", status: "raised",
    description: `Filing is time-barred: limitation ran out on ${a.dueDate} and the case was filed ${a.delayDays} day(s) late.` +
      (a.condonable ? " An application to condone the delay may be filed." : " The limitation period is not condonable."),
    createdBy: ctx.actorId, updatedBy: ctx.actorId,
  });
  await emit(tx, ctx, EVENTS.defectRaised,
    { caseId: input.caseId, defectId, category: LIMITATION_DEFECT_CATEGORY, severity: "major", rectificationDeadline: null },
    { action: "raise_limitation_defect", resourceType: "court_defect", resourceId: defectId });
  return true;
}

// ─── Appeal hook (§25.1) ────────────────────────────────────────────────────────

/** Message for a time-barred appeal (shared by the command pre-check and the consumer backstop). */
export function limitationBarredMessage(a: LimitationAssessment): string {
  return `LIMITATION_BARRED: limitation for ${a.triggerKind} (from ${a.triggerDate}) ended on ${a.dueDate}; ` +
    `the appeal is ${a.delayDays} day(s) late` +
    (a.condonable ? " — file and obtain approval of a delay-condonation application first." : " and the period is not condonable.");
}

/** Assess an appeal of `appealType` against `originalCaseId` filed on `filedOn`. */
export async function assessAppealLimitation(
  tx: Tx, input: { tenantId: string; originalCaseId: string; appealType: string; filedOn: string },
): Promise<LimitationAssessment> {
  const kind = APPEAL_TYPE_TRIGGER[input.appealType] ?? "appeal_order_date";
  return assessLimitation(tx, { tenantId: input.tenantId, caseId: input.originalCaseId, triggerKind: kind, filedOn: input.filedOn });
}

/** Link the case's clock to the appeal that relied on it (so condonation/audit can trace it). */
export async function linkClockToAppeal(tx: Tx, tenantId: string, clockId: string, appealId: string): Promise<void> {
  await tx.update(limitationClock).set({ appealId }).where(and(eq(limitationClock.tenantId, tenantId), eq(limitationClock.id, clockId)));
}
