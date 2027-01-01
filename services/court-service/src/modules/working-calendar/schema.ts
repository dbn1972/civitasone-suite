/**
 * working-calendar — Drizzle table definitions (mirror migrations/0032_court_working_calendar.sql
 * column-for-column). Three tables in the `court` PG schema.
 */
import { pgSchema, uuid, integer, date, varchar, timestamp, boolean } from "drizzle-orm/pg-core";

export const courtSchema = pgSchema("court");

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  version:   integer("version").notNull().default(1),
};

export const courtWorkingCalendarConfig = courtSchema.table("court_working_calendar_config", {
  id:              uuid("id").primaryKey().defaultRandom(),
  tenantId:        uuid("tenant_id").notNull(),
  courtId:         uuid("court_id"),
  weeklyOffDays:   integer("weekly_off_days").array().notNull().default([0, 6]),
  rolloverEnabled: boolean("rollover_enabled").notNull().default(true),
  ...audit,
});

export const courtHoliday = courtSchema.table("court_holiday", {
  id:              uuid("id").primaryKey().defaultRandom(),
  tenantId:        uuid("tenant_id").notNull(),
  courtId:         uuid("court_id"),
  holidayDate:     date("holiday_date").notNull(),
  name:            varchar("name", { length: 200 }).notNull(),
  scope:           varchar("scope", { length: 16 }).notNull().default("national"),
  recurringAnnual: boolean("recurring_annual").notNull().default(false),
  active:          boolean("active").notNull().default(true),
  ...audit,
});

export const courtVacation = courtSchema.table("court_vacation", {
  id:        uuid("id").primaryKey().defaultRandom(),
  tenantId:  uuid("tenant_id").notNull(),
  courtId:   uuid("court_id"),
  name:      varchar("name", { length: 200 }).notNull(),
  startDate: date("start_date").notNull(),
  endDate:   date("end_date").notNull(),
  active:    boolean("active").notNull().default(true),
  ...audit,
});

export type CalendarConfigRow = typeof courtWorkingCalendarConfig.$inferSelect;
export type HolidayRowDb = typeof courtHoliday.$inferSelect;
export type VacationRowDb = typeof courtVacation.$inferSelect;

export const workingCalendarSchema = { courtWorkingCalendarConfig, courtHoliday, courtVacation };
