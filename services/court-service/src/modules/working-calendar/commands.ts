import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { httpError } from "../../shared/context.js";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import * as repo from "./repo.js";
import {
  deriveHolidayId, deriveVacationId, deriveCalendarConfigId, normalizeWeeklyOff, isValidIsoDate,
} from "./domain.js";
import {
  createHolidayBody, updateHolidayBody, createVacationBody, updateVacationBody, versionBody, upsertConfigBody,
  type CreateHolidayBody, type UpdateHolidayBody, type CreateVacationBody, type UpdateVacationBody,
  type VersionBody, type UpsertConfigBody,
} from "./validators.js";

async function publish(ctx: RequestContext, topic: string, messageId: string, payload: Record<string, unknown>): Promise<void> {
  await queue.publish(topic, {
    messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { ...payload, tenantId: ctx.tenantId },
  });
}
const mid = (ctx: RequestContext, key: string): string => deterministicId(COURT_NAMESPACE, `${ctx.tenantId}:${key}`);

function checkVersion(current: { version: number }, expected: number): void {
  if (current.version !== expected) {
    throw httpError("CALENDAR_VERSION_CONFLICT", `Expected version ${expected}, found ${current.version}`);
  }
}

// ─── Holidays ───────────────────────────────────────────────────────────────────

export async function createHoliday(ctx: RequestContext, input: CreateHolidayBody) {
  const b = createHolidayBody.parse(input);
  const courtId = b.courtId ?? null;
  const id = deriveHolidayId(ctx.tenantId, courtId, b.holidayDate, b.name);
  await publish(ctx, COMMANDS.createHoliday, id, { id, courtId, holidayDate: b.holidayDate, name: b.name, scope: b.scope, recurringAnnual: b.recurringAnnual });
  return { accepted: true as const, holidayId: id };
}

export async function updateHoliday(ctx: RequestContext, id: string, input: UpdateHolidayBody) {
  const b = updateHolidayBody.parse(input);
  const cur = await repo.getHoliday(ctx.tenantId, id);
  if (!cur) throw httpError("CALENDAR_ENTRY_NOT_FOUND", `Holiday not found: ${id}`);
  checkVersion(cur, b.expectedVersion);
  if ((b.scope ?? cur.scope) === "court" && !cur.courtId) {
    throw httpError("CALENDAR_INVALID", "a court-scoped holiday must belong to a court");
  }
  await publish(ctx, COMMANDS.updateHoliday, mid(ctx, `wcal-holiday-update:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, holidayId: id };
}

export async function deactivateHoliday(ctx: RequestContext, id: string, input: VersionBody) {
  const b = versionBody.parse(input);
  const cur = await repo.getHoliday(ctx.tenantId, id);
  if (!cur) throw httpError("CALENDAR_ENTRY_NOT_FOUND", `Holiday not found: ${id}`);
  checkVersion(cur, b.expectedVersion);
  await publish(ctx, COMMANDS.deactivateHoliday, mid(ctx, `wcal-holiday-deactivate:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, holidayId: id };
}

// ─── Vacations ──────────────────────────────────────────────────────────────────

export async function createVacation(ctx: RequestContext, input: CreateVacationBody) {
  const b = createVacationBody.parse(input);
  const courtId = b.courtId ?? null;
  const id = deriveVacationId(ctx.tenantId, courtId, b.startDate, b.name);
  await publish(ctx, COMMANDS.createVacation, id, { id, courtId, name: b.name, startDate: b.startDate, endDate: b.endDate });
  return { accepted: true as const, vacationId: id };
}

export async function updateVacation(ctx: RequestContext, id: string, input: UpdateVacationBody) {
  const b = updateVacationBody.parse(input);
  const cur = await repo.getVacation(ctx.tenantId, id);
  if (!cur) throw httpError("CALENDAR_ENTRY_NOT_FOUND", `Vacation not found: ${id}`);
  checkVersion(cur, b.expectedVersion);
  const start = b.startDate ?? cur.startDate;
  const end = b.endDate ?? cur.endDate;
  if (!isValidIsoDate(start) || !isValidIsoDate(end) || end < start) {
    throw httpError("CALENDAR_INVALID", "endDate must not precede startDate");
  }
  await publish(ctx, COMMANDS.updateVacation, mid(ctx, `wcal-vacation-update:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, vacationId: id };
}

export async function deactivateVacation(ctx: RequestContext, id: string, input: VersionBody) {
  const b = versionBody.parse(input);
  const cur = await repo.getVacation(ctx.tenantId, id);
  if (!cur) throw httpError("CALENDAR_ENTRY_NOT_FOUND", `Vacation not found: ${id}`);
  checkVersion(cur, b.expectedVersion);
  await publish(ctx, COMMANDS.deactivateVacation, mid(ctx, `wcal-vacation-deactivate:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, vacationId: id };
}

// ─── Weekly-off / rollover config ───────────────────────────────────────────────

export async function upsertCalendarConfig(ctx: RequestContext, input: UpsertConfigBody) {
  const b = upsertConfigBody.parse(input);
  let weeklyOffDays: number[];
  try { weeklyOffDays = normalizeWeeklyOff(b.weeklyOffDays); } catch (e) { throw httpError("CALENDAR_INVALID", (e as Error).message); }
  const courtId = b.courtId ?? null;
  const cur = await repo.getConfig(ctx.tenantId, courtId);
  if (cur) {
    if (b.expectedVersion === undefined) throw httpError("CALENDAR_VERSION_CONFLICT", "expectedVersion is required to change an existing calendar config");
    checkVersion(cur, b.expectedVersion);
  }
  const id = deriveCalendarConfigId(ctx.tenantId, courtId);
  await publish(ctx, COMMANDS.upsertCalendarConfig, mid(ctx, `wcal-config:${id}:${cur?.version ?? 0}:${weeklyOffDays.join(",")}:${b.rolloverEnabled}`), {
    id, courtId, weeklyOffDays, rolloverEnabled: b.rolloverEnabled, expectedVersion: cur?.version ?? null,
  });
  return { accepted: true as const, configId: id };
}
