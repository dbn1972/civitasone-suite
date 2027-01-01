/**
 * working-calendar service — the transactional building block other modules (limitation-sla)
 * call INSIDE their own consumer/read transaction. Resolves the effective calendar for a court
 * (court-specific → tenant default); null means "no calendar configured / rollover off".
 */
import * as repo from "./repo.js";
import { buildEffectiveCalendar, type WorkingCalendar } from "./domain.js";

export async function resolveWorkingCalendarTx(
  tx: repo.Writer, tenantId: string, courtId: string | null,
): Promise<WorkingCalendar | null> {
  const configs = await repo.listConfigsTx(tx, tenantId, courtId);
  const holidays = await repo.listActiveHolidaysTx(tx, tenantId, courtId);
  const vacations = await repo.listActiveVacationsTx(tx, tenantId, courtId);
  return buildEffectiveCalendar(
    courtId,
    configs.map((c) => ({ courtId: c.courtId, weeklyOffDays: c.weeklyOffDays, rolloverEnabled: c.rolloverEnabled })),
    holidays.map((h) => ({ courtId: h.courtId, holidayDate: h.holidayDate, name: h.name, recurringAnnual: h.recurringAnnual })),
    vacations.map((v) => ({ courtId: v.courtId, name: v.name, startDate: v.startDate, endDate: v.endDate })),
  );
}
