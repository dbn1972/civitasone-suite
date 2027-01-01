import { NonRetryableError, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { markProcessed, versionedUpdate } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import { resolveWorkingCalendarTx } from "../working-calendar/service.js";
import { limitationClock, delayCondonation, slaTracker, reservedOrder } from "./schema.js";
import {
  newClock, evaluateClockStatus, isExpiring, daysRemaining, applyCondonation, assertCondonationChecker,
  assertCondonationTransition, assertReservedTransition, assertValidExtension, evaluateSla, evaluateReserved,
  istDateOf, deriveClockId, DEFAULT_EXPIRY_WARNING_DAYS, type LimitationTriggerKind, type ClockStatus,
} from "./domain.js";

type ComputePayload = { caseId: string; clockId: string; tenantId: string; triggerKind: LimitationTriggerKind; triggerDate?: string };
type FilePayload = { condonationId: string; clockId: string; caseId: string; appealId: string | null; tenantId: string; reason: string; daysSought: number };
type DecidePayload = {
  condonationId: string; tenantId: string; decision: "approved" | "rejected";
  grantedDays?: number; waive?: boolean; remarks?: string; expectedVersion: number;
};
type SlaPayload = { caseId: string; tenantId: string; action: "pause" | "resume"; reason: string | null; on: string };
type ExtendPayload = { reservedOrderId: string; tenantId: string; newExpectedDate: string; extensionRef: string; expectedVersion: number };
type SweepPayload = { tenantId: string; asOf: string; expiryWarningDays: number | null };

const SWEEP_BATCH = 500;

/**
 * limitation-sla consumer — every handler is ONE tenant-scoped tx: markProcessed dedupe →
 * read → NonRetryable on not-found / version-conflict / illegal transition / maker-checker
 * violation → version-guarded write → domain event + audit, all together.
 */
export function registerLimitationSlaConsumers(
  register: <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>) => void,
): void {
  // Compute / refresh a limitation clock (§9.4).
  register<ComputePayload>(COMMANDS.computeLimitation, async (msg) => {
    const p = msg.payload;
    const asOf = istDateOf(new Date());
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const c = await repo.getCaseCore(tx, p.tenantId, p.caseId);
      if (!c) throw new NonRetryableError(`CASE_NOT_FOUND: ${p.caseId}`);
      const rule = await service.loadLimitationRule(tx, p.tenantId, c.caseType, p.triggerKind);
      if (!rule) throw new NonRetryableError(`LIMITATION_NOT_APPLICABLE: no rule for ${p.triggerKind}`);
      const triggerDate = p.triggerDate ?? await repo.getLatestOrderDate(tx, p.tenantId, p.caseId);
      if (!triggerDate) throw new NonRetryableError("LIMITATION_NOT_APPLICABLE: no trigger date");

      const calendar = await resolveWorkingCalendarTx(tx, p.tenantId, c.courtId ?? null);
      const fresh = newClock(triggerDate, rule.periodDays, calendar);
      const status = evaluateClockStatus(fresh, asOf);
      const clockId = p.clockId || deriveClockId(p.tenantId, p.caseId, p.triggerKind);
      const existing = await repo.getClockByCaseKind(tx, p.tenantId, p.caseId, p.triggerKind);
      if (!existing) {
        await repo.insertClock(tx, {
          id: clockId, tenantId: p.tenantId, caseId: p.caseId, triggerKind: p.triggerKind, triggerDate,
          periodDays: rule.periodDays, originalDueDate: fresh.originalDueDate, dueDate: fresh.dueDate, status,
          expiredOn: status === "expired" ? asOf : null, createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      } else if (existing.triggerDate === triggerDate && existing.periodDays === rule.periodDays) {
        return; // identical recompute → no-op
      } else if (existing.status === "condoned" || existing.status === "waived" || existing.condonationRef) {
        throw new NonRetryableError(`LIMITATION_CLOCK_LOCKED: clock ${existing.id} already carries a condonation decision`);
      } else {
        await versionedUpdate(tx, limitationClock, {
          id: existing.id, tenantId: p.tenantId, expectedVersion: existing.version,
          set: {
            triggerDate, periodDays: rule.periodDays, originalDueDate: fresh.originalDueDate, dueDate: fresh.dueDate,
            status, expiredOn: status === "expired" ? asOf : null, expiringNotifiedOn: null,
            updatedBy: msg.actorId, updatedAt: new Date(),
          },
          entity: "limitation_clock",
        });
      }
      await service.emit(tx, ctx, EVENTS.limitationComputed, {
        caseId: p.caseId, clockId: existing?.id ?? clockId, triggerKind: p.triggerKind, triggerDate,
        periodDays: rule.periodDays, dueDate: fresh.dueDate,
        rawDueDate: fresh.rawDueDate, rolledOver: fresh.rawDueDate !== fresh.dueDate,
      }, { action: "compute_limitation", resourceType: "court_limitation_clock", resourceId: existing?.id ?? clockId });
    });
  });

  // File a delay-condonation application (§25.1).
  register<FilePayload>(COMMANDS.fileCondonation, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const clock = await repo.getClockById(tx, p.tenantId, p.clockId);
      if (!clock) throw new NonRetryableError(`LIMITATION_NOT_FOUND: ${p.clockId}`);
      if (clock.status === "waived") throw new NonRetryableError("LIMITATION_NOT_APPLICABLE: limitation already waived");
      await repo.insertCondonation(tx, {
        id: p.condonationId, tenantId: p.tenantId, clockId: p.clockId, caseId: clock.caseId, appealId: clock.appealId,
        reason: p.reason, daysSought: p.daysSought, requestedBy: msg.actorId, status: "filed",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await service.emit(tx, ctx, EVENTS.delayCondonationFiled, {
        caseId: clock.caseId, clockId: p.clockId, condonationId: p.condonationId, daysSought: p.daysSought,
      }, { action: "file_condonation", resourceType: "court_delay_condonation", resourceId: p.condonationId });
    });
  });

  // Decide a condonation — maker-checker (§25.1): decider != applicant, enforced before any write.
  register<DecidePayload>(COMMANDS.decideCondonation, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cond = await repo.getCondonationById(tx, p.tenantId, p.condonationId);
      if (!cond) throw new NonRetryableError(`CONDONATION_NOT_FOUND: ${p.condonationId}`);
      if (cond.status === p.decision) return; // already decided this way
      if (cond.version !== p.expectedVersion) {
        throw new NonRetryableError(`VERSION_CONFLICT: condonation ${p.condonationId} expected v${p.expectedVersion}, found v${cond.version}`);
      }
      try {
        assertCondonationChecker(cond.requestedBy, msg.actorId);
        assertCondonationTransition(cond.status, p.decision);
      } catch (e) { throw new NonRetryableError((e as Error).message); }

      const clock = await repo.getClockById(tx, p.tenantId, cond.clockId);
      if (!clock) throw new NonRetryableError(`LIMITATION_NOT_FOUND: ${cond.clockId}`);

      if (p.decision === "rejected") {
        await versionedUpdate(tx, delayCondonation, {
          id: cond.id, tenantId: p.tenantId, expectedVersion: cond.version,
          set: { status: "rejected", decidedBy: msg.actorId, decidedAt: new Date(), decisionRemarks: p.remarks ?? null, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "delay_condonation",
        });
        await service.emit(tx, ctx, EVENTS.delayCondonationRejected,
          { caseId: cond.caseId, clockId: cond.clockId, condonationId: cond.id },
          { action: "reject_condonation", resourceType: "court_delay_condonation", resourceId: cond.id });
        return;
      }

      const c = await repo.getCaseCore(tx, p.tenantId, cond.caseId);
      const rule = await service.loadLimitationRule(tx, p.tenantId, c?.caseType ?? null, clock.triggerKind as LimitationTriggerKind);
      const waive = p.waive === true;
      const grantedDays = Math.min(p.grantedDays ?? cond.daysSought, cond.daysSought);
      let applied: { status: ClockStatus; dueDate: string; newDueDate: string | null };
      try {
        applied = applyCondonation(clock, { maxCondonationDays: rule?.maxCondonationDays ?? null }, { grantedDays, waive });
      } catch (e) { throw new NonRetryableError((e as Error).message); }

      await versionedUpdate(tx, delayCondonation, {
        id: cond.id, tenantId: p.tenantId, expectedVersion: cond.version,
        set: {
          status: "approved", decidedBy: msg.actorId, decidedAt: new Date(), grantedDays: waive ? null : grantedDays,
          waived: waive, newDueDate: applied.newDueDate, decisionRemarks: p.remarks ?? null,
          updatedBy: msg.actorId, updatedAt: new Date(),
        },
        entity: "delay_condonation",
      });
      await versionedUpdate(tx, limitationClock, {
        id: clock.id, tenantId: p.tenantId, expectedVersion: clock.version,
        set: { status: applied.status, dueDate: applied.dueDate, condonationRef: cond.id, updatedBy: msg.actorId, updatedAt: new Date() },
        entity: "limitation_clock",
      });
      await service.emit(tx, ctx, EVENTS.delayCondonationApproved, {
        caseId: cond.caseId, clockId: cond.clockId, condonationId: cond.id,
        grantedDays: waive ? null : grantedDays, waived: waive, newDueDate: applied.newDueDate,
      }, { action: "approve_condonation", resourceType: "court_delay_condonation", resourceId: cond.id });
    });
  });

  // Manual SLA pause/resume (e.g. a stay order).
  register<SlaPayload>(COMMANDS.transitionSla, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      await service.transitionSla(tx, ctx, { caseId: p.caseId, action: p.action, on: p.on, reason: p.reason });
    });
  });

  // Extend a reserved order's expected pronouncement date (§24).
  register<ExtendPayload>(COMMANDS.extendReservedOrder, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const row = await repo.getReservedById(tx, p.tenantId, p.reservedOrderId);
      if (!row) throw new NonRetryableError(`RESERVED_ORDER_NOT_FOUND: ${p.reservedOrderId}`);
      if (row.version !== p.expectedVersion) {
        throw new NonRetryableError(`VERSION_CONFLICT: reserved order ${row.id} expected v${p.expectedVersion}, found v${row.version}`);
      }
      try {
        assertReservedTransition(row.status, "extended");
        assertValidExtension(row.expectedPronouncementDate, p.newExpectedDate);
      } catch (e) { throw new NonRetryableError((e as Error).message); }
      await versionedUpdate(tx, reservedOrder, {
        id: row.id, tenantId: p.tenantId, expectedVersion: row.version,
        set: {
          status: "extended", expectedPronouncementDate: p.newExpectedDate, extensionRef: p.extensionRef,
          overdueNotifiedOn: null, updatedBy: msg.actorId, updatedAt: new Date(),
        },
        entity: "reserved_order",
      });
      await service.emit(tx, ctx, EVENTS.reservedOrderExtended, {
        caseId: row.caseId, reservedOrderId: row.id, expectedPronouncementDate: p.newExpectedDate, extensionRef: p.extensionRef,
      }, { action: "extend_reserved_order", resourceType: "court_reserved_order", resourceId: row.id });
    });
  });

  // Sweep: emit LimitationExpiring/Expired, SlaBreached and ReservedOrderOverdue for the tenant as of `asOf`.
  register<SweepPayload>(COMMANDS.sweepLimitationSla, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const asOf = p.asOf;
      const window = p.expiryWarningDays ?? DEFAULT_EXPIRY_WARNING_DAYS;

      for (const clock of await repo.listSweepableClocks(tx, p.tenantId, SWEEP_BATCH)) {
        const next = evaluateClockStatus(clock as never, asOf);
        if (next === "expired" && clock.status !== "expired") {
          await versionedUpdate(tx, limitationClock, {
            id: clock.id, tenantId: p.tenantId, expectedVersion: clock.version,
            set: { status: "expired", expiredOn: asOf, updatedBy: msg.actorId, updatedAt: new Date() },
            entity: "limitation_clock",
          });
          await service.emit(tx, ctx, EVENTS.limitationExpired,
            { caseId: clock.caseId, clockId: clock.id, dueDate: clock.dueDate, expiredOn: asOf },
            { action: "limitation_expired", resourceType: "court_limitation_clock", resourceId: clock.id });
        } else if (isExpiring(clock as never, asOf, window) && !clock.expiringNotifiedOn) {
          await versionedUpdate(tx, limitationClock, {
            id: clock.id, tenantId: p.tenantId, expectedVersion: clock.version,
            set: { expiringNotifiedOn: asOf, updatedBy: msg.actorId, updatedAt: new Date() },
            entity: "limitation_clock",
          });
          await service.emit(tx, ctx, EVENTS.limitationExpiring,
            { caseId: clock.caseId, clockId: clock.id, dueDate: clock.dueDate, daysRemaining: daysRemaining(clock, asOf) });
        }
      }

      for (const row of await repo.listSweepableSla(tx, p.tenantId, SWEEP_BATCH)) {
        const ev = evaluateSla(service.slaRowToState(row), asOf);
        if (ev.status !== "breached") continue;
        await versionedUpdate(tx, slaTracker, {
          id: row.id, tenantId: p.tenantId, expectedVersion: row.version,
          set: { status: "breached", breachedOn: ev.breachedOn, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "sla_tracker",
        });
        await service.emit(tx, ctx, EVENTS.slaBreached,
          { caseId: row.caseId, slaId: row.id, slaKind: row.slaKind, targetDate: ev.targetDate, breachedOn: ev.breachedOn, late: false },
          { action: "sla_breached", resourceType: "court_sla", resourceId: row.id });
      }

      for (const row of await repo.listSweepableReserved(tx, p.tenantId, SWEEP_BATCH)) {
        const ev = evaluateReserved(row, asOf);
        if (ev.status !== "overdue") continue;
        await versionedUpdate(tx, reservedOrder, {
          id: row.id, tenantId: p.tenantId, expectedVersion: row.version,
          set: { status: "overdue", overdueNotifiedOn: asOf, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "reserved_order",
        });
        await service.emit(tx, ctx, EVENTS.reservedOrderOverdue,
          { caseId: row.caseId, reservedOrderId: row.id, expectedPronouncementDate: row.expectedPronouncementDate, overdueByDays: ev.overdueByDays },
          { action: "reserved_order_overdue", resourceType: "court_reserved_order", resourceId: row.id });
      }
    });
  });
}
