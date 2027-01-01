import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { resolveContext, requireRole, HttpError, httpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  idParam, listHolidaysQuery, listVacationsQuery, createHolidayBody, updateHolidayBody, createVacationBody,
  updateVacationBody, versionBody, upsertConfigBody, configQuery, resolveQuery,
} from "./validators.js";
import { DEFAULT_WEEKLY_OFF_DAYS, isWorkingDay, nextWorkingDay, addWorkingDays } from "./domain.js";

const READ_ROLES = ["registrar", "court_admin", "judge", "court_clerk", "super_admin"];
const WRITE_ROLES = ["court_admin", "super_admin"];

const scopeOf = (c: string | undefined): string | null | undefined => (c === undefined ? undefined : c === "default" ? null : c);

export async function workingCalendarRoutes(app: FastifyInstance): Promise<void> {
  // ── Holidays ──
  app.post("/v1/court/working-calendar/holidays", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    return reply.code(202).send(await commands.createHoliday(ctx, createHolidayBody.parse(req.body)));
  });
  app.get("/v1/court/working-calendar/holidays", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = listHolidaysQuery.parse(req.query);
    const items = await repo.listHolidays(ctx.tenantId, { courtId: scopeOf(q.courtId), year: q.year, includeInactive: q.includeInactive });
    return reply.send({ items, count: items.length });
  });
  app.patch("/v1/court/working-calendar/holidays/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.updateHoliday(ctx, id, updateHolidayBody.parse(req.body)));
  });
  app.post("/v1/court/working-calendar/holidays/:id/deactivate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.deactivateHoliday(ctx, id, versionBody.parse(req.body)));
  });

  // ── Vacations ──
  app.post("/v1/court/working-calendar/vacations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    return reply.code(202).send(await commands.createVacation(ctx, createVacationBody.parse(req.body)));
  });
  app.get("/v1/court/working-calendar/vacations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = listVacationsQuery.parse(req.query);
    const items = await repo.listVacations(ctx.tenantId, { courtId: scopeOf(q.courtId), includeInactive: q.includeInactive });
    return reply.send({ items, count: items.length });
  });
  app.patch("/v1/court/working-calendar/vacations/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.updateVacation(ctx, id, updateVacationBody.parse(req.body)));
  });
  app.post("/v1/court/working-calendar/vacations/:id/deactivate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.code(202).send(await commands.deactivateVacation(ctx, id, versionBody.parse(req.body)));
  });

  // ── Weekly-off pattern / rollover switch ──
  app.put("/v1/court/working-calendar/config", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITE_ROLES);
    return reply.code(202).send(await commands.upsertCalendarConfig(ctx, upsertConfigBody.parse(req.body)));
  });
  app.get("/v1/court/working-calendar/config", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = configQuery.parse(req.query);
    const courtId = scopeOf(q.courtId) ?? null;
    const row = await repo.getConfig(ctx.tenantId, courtId);
    return reply.send({
      courtId, configured: !!row,
      config: row ?? { weeklyOffDays: [...DEFAULT_WEEKLY_OFF_DAYS], rolloverEnabled: true },
    });
  });

  // ── Effective calendar for a court + working-day helpers ──
  app.get("/v1/court/working-calendar/resolve", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = resolveQuery.parse(req.query);
    const cal = await scopedRead((tx) => service.resolveWorkingCalendarTx(tx, ctx.tenantId, q.courtId ?? null));
    if (!cal) {
      return reply.send({
        courtId: q.courtId ?? null, calendarConfigured: false, date: q.date, isWorkingDay: null,
        nextWorkingDay: q.date, ...(q.addWorkingDays === undefined ? {} : { addWorkingDays: q.addWorkingDays, shifted: null }),
      });
    }
    try {
      return reply.send({
        courtId: q.courtId ?? null, calendarConfigured: true, weeklyOffDays: cal.weeklyOffDays,
        holidayCount: cal.holidays.length, vacationCount: cal.vacations.length,
        date: q.date, isWorkingDay: isWorkingDay(q.date, cal), nextWorkingDay: nextWorkingDay(q.date, cal),
        ...(q.addWorkingDays === undefined ? {} : { addWorkingDays: q.addWorkingDays, shifted: addWorkingDays(q.date, q.addWorkingDays, cal) }),
      });
    } catch (e) {
      throw httpError("CALENDAR_INVALID", (e as Error).message);
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: { code: "VALIDATION_FAILED", message: "Invalid request", details: err.issues } });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    _req.log.error({ err }, "working-calendar route error");
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Internal error" } });
  });
}
