import { eq, and, asc, or, isNull, sql } from "drizzle-orm";
import { db, scopedRead } from "../../shared/db.js";
import { courtWorkingCalendarConfig, courtHoliday, courtVacation } from "./schema.js";
import type { CalendarConfigRow, HolidayRowDb, VacationRowDb } from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;
export type { CalendarConfigRow, HolidayRowDb, VacationRowDb };

/** `court_id` filter: the court's own rows plus the tenant-default (NULL) rows. */
const courtOrDefault = (table: typeof courtHoliday | typeof courtVacation | typeof courtWorkingCalendarConfig, courtId: string | null) =>
  courtId ? or(eq(table.courtId, courtId), isNull(table.courtId)) : isNull(table.courtId);

// ─── Effective-calendar reads (inside the caller's tx) ──────────────────────────

export async function listConfigsTx(tx: Writer, tenantId: string, courtId: string | null): Promise<CalendarConfigRow[]> {
  return tx.select().from(courtWorkingCalendarConfig)
    .where(and(eq(courtWorkingCalendarConfig.tenantId, tenantId), courtOrDefault(courtWorkingCalendarConfig, courtId)));
}

export async function listActiveHolidaysTx(tx: Writer, tenantId: string, courtId: string | null): Promise<HolidayRowDb[]> {
  return tx.select().from(courtHoliday)
    .where(and(eq(courtHoliday.tenantId, tenantId), eq(courtHoliday.active, true), courtOrDefault(courtHoliday, courtId)))
    .orderBy(asc(courtHoliday.holidayDate));
}

export async function listActiveVacationsTx(tx: Writer, tenantId: string, courtId: string | null): Promise<VacationRowDb[]> {
  return tx.select().from(courtVacation)
    .where(and(eq(courtVacation.tenantId, tenantId), eq(courtVacation.active, true), courtOrDefault(courtVacation, courtId)))
    .orderBy(asc(courtVacation.startDate));
}

// ─── Master CRUD ────────────────────────────────────────────────────────────────

export async function getHolidayTx(tx: Writer, tenantId: string, id: string): Promise<HolidayRowDb | undefined> {
  const rows = await tx.select().from(courtHoliday).where(and(eq(courtHoliday.tenantId, tenantId), eq(courtHoliday.id, id))).limit(1);
  return rows[0];
}
export async function getHoliday(tenantId: string, id: string): Promise<HolidayRowDb | undefined> {
  return scopedRead((tx) => getHolidayTx(tx, tenantId, id));
}
export async function insertHoliday(tx: Writer, row: typeof courtHoliday.$inferInsert): Promise<void> {
  await tx.insert(courtHoliday).values(row).onConflictDoNothing({ target: courtHoliday.id });
}

export async function getVacationTx(tx: Writer, tenantId: string, id: string): Promise<VacationRowDb | undefined> {
  const rows = await tx.select().from(courtVacation).where(and(eq(courtVacation.tenantId, tenantId), eq(courtVacation.id, id))).limit(1);
  return rows[0];
}
export async function getVacation(tenantId: string, id: string): Promise<VacationRowDb | undefined> {
  return scopedRead((tx) => getVacationTx(tx, tenantId, id));
}
export async function insertVacation(tx: Writer, row: typeof courtVacation.$inferInsert): Promise<void> {
  await tx.insert(courtVacation).values(row).onConflictDoNothing({ target: courtVacation.id });
}

export async function getConfigTx(tx: Writer, tenantId: string, courtId: string | null): Promise<CalendarConfigRow | undefined> {
  const rows = await tx.select().from(courtWorkingCalendarConfig).where(and(
    eq(courtWorkingCalendarConfig.tenantId, tenantId),
    courtId ? eq(courtWorkingCalendarConfig.courtId, courtId) : isNull(courtWorkingCalendarConfig.courtId),
  )).limit(1);
  return rows[0];
}
export async function getConfig(tenantId: string, courtId: string | null): Promise<CalendarConfigRow | undefined> {
  return scopedRead((tx) => getConfigTx(tx, tenantId, courtId));
}
export async function insertConfig(tx: Writer, row: typeof courtWorkingCalendarConfig.$inferInsert): Promise<void> {
  await tx.insert(courtWorkingCalendarConfig).values(row).onConflictDoNothing({ target: courtWorkingCalendarConfig.id });
}

export async function listHolidays(
  tenantId: string, f: { courtId?: string | null | undefined; year?: number | undefined; includeInactive?: boolean | undefined },
): Promise<HolidayRowDb[]> {
  return scopedRead((tx) => tx.select().from(courtHoliday).where(and(
    eq(courtHoliday.tenantId, tenantId),
    f.includeInactive ? undefined : eq(courtHoliday.active, true),
    f.courtId === undefined ? undefined : f.courtId === null ? isNull(courtHoliday.courtId) : eq(courtHoliday.courtId, f.courtId),
    f.year === undefined ? undefined : or(
      sql`extract(year from ${courtHoliday.holidayDate}) = ${f.year}`, eq(courtHoliday.recurringAnnual, true)),
  )).orderBy(asc(courtHoliday.holidayDate)));
}

export async function listVacations(
  tenantId: string, f: { courtId?: string | null | undefined; includeInactive?: boolean | undefined },
): Promise<VacationRowDb[]> {
  return scopedRead((tx) => tx.select().from(courtVacation).where(and(
    eq(courtVacation.tenantId, tenantId),
    f.includeInactive ? undefined : eq(courtVacation.active, true),
    f.courtId === undefined ? undefined : f.courtId === null ? isNull(courtVacation.courtId) : eq(courtVacation.courtId, f.courtId),
  )).orderBy(asc(courtVacation.startDate)));
}
