import { NonRetryableError, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed, versionedUpdate, VersionConflictError } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import { courtHoliday, courtVacation, courtWorkingCalendarConfig } from "./schema.js";
import { normalizeWeeklyOff, isValidIsoDate } from "./domain.js";

type Base = { tenantId: string };
type CreateHolidayP = Base & { id: string; courtId: string | null; holidayDate: string; name: string; scope: string; recurringAnnual: boolean };
type UpdateHolidayP = Base & { id: string; expectedVersion: number; holidayDate?: string; name?: string; scope?: string; recurringAnnual?: boolean };
type DeactivateP = Base & { id: string; expectedVersion: number };
type CreateVacationP = Base & { id: string; courtId: string | null; name: string; startDate: string; endDate: string };
type UpdateVacationP = Base & { id: string; expectedVersion: number; name?: string; startDate?: string; endDate?: string };
type ConfigP = Base & { id: string; courtId: string | null; weeklyOffDays: number[]; rolloverEnabled: boolean; expectedVersion: number | null };

type Ctx = { tenantId: string; actorId: string; correlationId: string };

async function emit(
  tx: Parameters<typeof markProcessed>[0], ctx: Ctx, topic: string, payload: Record<string, unknown>,
  audit: { action: string; resourceType: string; resourceId: string },
): Promise<void> {
  await enqueue(tx, { topic, eventType: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, payload });
  await enqueue(tx, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId,
    payload: { service: "court", ...audit, outcome: "success" },
  });
}

/** A lost optimistic-lock race is a permanent outcome — dead-letter, never retry. */
async function guarded(fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) {
    if (e instanceof VersionConflictError) throw new NonRetryableError(`CALENDAR_VERSION_CONFLICT: ${e.message}`);
    throw e;
  }
}

/**
 * working-calendar consumers — each handler is ONE tenant-scoped tx: markProcessed dedupe →
 * read → NonRetryable on not-found/invalid → version-guarded write → event + audit together.
 */
export function registerWorkingCalendarConsumers(
  register: <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>) => void,
): void {
  register<CreateHolidayP>(COMMANDS.createHoliday, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      if (!isValidIsoDate(p.holidayDate)) throw new NonRetryableError(`CALENDAR_INVALID: bad holidayDate '${p.holidayDate}'`);
      await repo.insertHoliday(tx, {
        id: p.id, tenantId: p.tenantId, courtId: p.courtId, holidayDate: p.holidayDate, name: p.name,
        scope: p.scope, recurringAnnual: p.recurringAnnual, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await emit(tx, ctx, EVENTS.calendarHolidaySaved,
        { holidayId: p.id, courtId: p.courtId, holidayDate: p.holidayDate, name: p.name, scope: p.scope, recurringAnnual: p.recurringAnnual, action: "created" },
        { action: "create_holiday", resourceType: "court_holiday", resourceId: p.id });
    });
  });

  register<UpdateHolidayP>(COMMANDS.updateHoliday, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getHolidayTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`CALENDAR_ENTRY_NOT_FOUND: ${p.id}`);
      const next = {
        holidayDate: p.holidayDate ?? cur.holidayDate, name: p.name ?? cur.name,
        scope: p.scope ?? cur.scope, recurringAnnual: p.recurringAnnual ?? cur.recurringAnnual,
      };
      if (next.scope === "court" && !cur.courtId) throw new NonRetryableError("CALENDAR_INVALID: a court-scoped holiday must belong to a court");
      await versionedUpdate(tx, courtHoliday, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { ...next, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_holiday",
      });
      await emit(tx, ctx, EVENTS.calendarHolidaySaved, { holidayId: p.id, courtId: cur.courtId, ...next, action: "updated" },
        { action: "update_holiday", resourceType: "court_holiday", resourceId: p.id });
    }));
  });

  register<DeactivateP>(COMMANDS.deactivateHoliday, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getHolidayTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`CALENDAR_ENTRY_NOT_FOUND: ${p.id}`);
      if (!cur.active) return;
      await versionedUpdate(tx, courtHoliday, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { active: false, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_holiday",
      });
      await emit(tx, ctx, EVENTS.calendarHolidayDeactivated, { holidayId: p.id, courtId: cur.courtId },
        { action: "deactivate_holiday", resourceType: "court_holiday", resourceId: p.id });
    }));
  });

  register<CreateVacationP>(COMMANDS.createVacation, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      if (!isValidIsoDate(p.startDate) || !isValidIsoDate(p.endDate) || p.endDate < p.startDate) {
        throw new NonRetryableError("CALENDAR_INVALID: vacation range is invalid");
      }
      await repo.insertVacation(tx, {
        id: p.id, tenantId: p.tenantId, courtId: p.courtId, name: p.name, startDate: p.startDate, endDate: p.endDate,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await emit(tx, ctx, EVENTS.calendarVacationSaved,
        { vacationId: p.id, courtId: p.courtId, name: p.name, startDate: p.startDate, endDate: p.endDate, action: "created" },
        { action: "create_vacation", resourceType: "court_vacation", resourceId: p.id });
    });
  });

  register<UpdateVacationP>(COMMANDS.updateVacation, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getVacationTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`CALENDAR_ENTRY_NOT_FOUND: ${p.id}`);
      const next = { name: p.name ?? cur.name, startDate: p.startDate ?? cur.startDate, endDate: p.endDate ?? cur.endDate };
      if (next.endDate < next.startDate) throw new NonRetryableError("CALENDAR_INVALID: endDate must not precede startDate");
      await versionedUpdate(tx, courtVacation, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { ...next, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_vacation",
      });
      await emit(tx, ctx, EVENTS.calendarVacationSaved, { vacationId: p.id, courtId: cur.courtId, ...next, action: "updated" },
        { action: "update_vacation", resourceType: "court_vacation", resourceId: p.id });
    }));
  });

  register<DeactivateP>(COMMANDS.deactivateVacation, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getVacationTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`CALENDAR_ENTRY_NOT_FOUND: ${p.id}`);
      if (!cur.active) return;
      await versionedUpdate(tx, courtVacation, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { active: false, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_vacation",
      });
      await emit(tx, ctx, EVENTS.calendarVacationDeactivated, { vacationId: p.id, courtId: cur.courtId },
        { action: "deactivate_vacation", resourceType: "court_vacation", resourceId: p.id });
    }));
  });

  register<ConfigP>(COMMANDS.upsertCalendarConfig, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      let weeklyOffDays: number[];
      try { weeklyOffDays = normalizeWeeklyOff(p.weeklyOffDays); } catch (e) { throw new NonRetryableError((e as Error).message); }
      const cur = await repo.getConfigTx(tx, p.tenantId, p.courtId);
      if (!cur) {
        await repo.insertConfig(tx, {
          id: p.id, tenantId: p.tenantId, courtId: p.courtId, weeklyOffDays, rolloverEnabled: p.rolloverEnabled,
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      } else {
        if (p.expectedVersion === null) throw new NonRetryableError("CALENDAR_VERSION_CONFLICT: config already exists; expectedVersion required");
        await versionedUpdate(tx, courtWorkingCalendarConfig, {
          id: cur.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
          set: { weeklyOffDays, rolloverEnabled: p.rolloverEnabled, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "court_working_calendar_config",
        });
      }
      await emit(tx, ctx, EVENTS.calendarConfigSaved,
        { configId: cur?.id ?? p.id, courtId: p.courtId, weeklyOffDays, rolloverEnabled: p.rolloverEnabled },
        { action: "upsert_calendar_config", resourceType: "court_working_calendar_config", resourceId: cur?.id ?? p.id });
    }));
  });
}
