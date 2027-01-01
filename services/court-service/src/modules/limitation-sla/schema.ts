/**
 * limitation-sla — Drizzle table definitions (mirror migrations/0022_court_limitation_sla.sql
 * column-for-column). Four tables in the `court` PG schema:
 * limitation_clock, delay_condonation, sla_tracker, reserved_order.
 * No money columns (spec §31 money rule: BigInt paise — n/a here).
 */
import { pgSchema, uuid, text, integer, date, varchar, timestamp, boolean } from "drizzle-orm/pg-core";

export const courtSchema = pgSchema("court");

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  version:   integer("version").notNull().default(1),
};

export const limitationClock = courtSchema.table("limitation_clock", {
  id:               uuid("id").primaryKey().defaultRandom(),
  tenantId:         uuid("tenant_id").notNull(),
  caseId:           uuid("case_id").notNull(),
  appealId:         uuid("appeal_id"),
  triggerKind:      varchar("trigger_kind", { length: 48 }).notNull(),
  triggerDate:      date("trigger_date").notNull(),
  periodDays:       integer("period_days").notNull(),
  originalDueDate:  date("original_due_date").notNull(),
  dueDate:          date("due_date").notNull(),
  status:           varchar("status", { length: 16 }).notNull().default("running"),
  condonationRef:   uuid("condonation_ref"),
  expiringNotifiedOn: date("expiring_notified_on"),
  expiredOn:        date("expired_on"),
  ...audit,
});

export const delayCondonation = courtSchema.table("delay_condonation", {
  id:              uuid("id").primaryKey().defaultRandom(),
  tenantId:        uuid("tenant_id").notNull(),
  clockId:         uuid("clock_id").notNull(),
  caseId:          uuid("case_id").notNull(),
  appealId:        uuid("appeal_id"),
  reason:          text("reason").notNull(),
  daysSought:      integer("days_sought").notNull(),
  requestedBy:     uuid("requested_by").notNull(),
  status:          varchar("status", { length: 16 }).notNull().default("filed"),
  decidedBy:       uuid("decided_by"),
  decidedAt:       timestamp("decided_at", { withTimezone: true }),
  grantedDays:     integer("granted_days"),
  waived:          boolean("waived").notNull().default(false),
  newDueDate:      date("new_due_date"),
  decisionRemarks: text("decision_remarks"),
  ...audit,
});

export const slaTracker = courtSchema.table("sla_tracker", {
  id:              uuid("id").primaryKey().defaultRandom(),
  tenantId:        uuid("tenant_id").notNull(),
  caseId:          uuid("case_id").notNull(),
  slaKind:         varchar("sla_kind", { length: 32 }).notNull().default("disposal"),
  startedOn:       date("started_on").notNull(),
  slaDays:         integer("sla_days").notNull(),
  targetDate:      date("target_date").notNull(),
  pausedTotalDays: integer("paused_total_days").notNull().default(0),
  pausedSince:     date("paused_since"),
  pauseReason:     text("pause_reason"),
  status:          varchar("status", { length: 16 }).notNull().default("running"),
  completedOn:     date("completed_on"),
  breachedOn:      date("breached_on"),
  ...audit,
});

export const reservedOrder = courtSchema.table("reserved_order", {
  id:                       uuid("id").primaryKey().defaultRandom(),
  tenantId:                 uuid("tenant_id").notNull(),
  caseId:                   uuid("case_id").notNull(),
  orderId:                  uuid("order_id"),
  reservedOn:               date("reserved_on").notNull(),
  maxDays:                  integer("max_days").notNull(),
  originalExpectedDate:     date("original_expected_date").notNull(),
  expectedPronouncementDate: date("expected_pronouncement_date").notNull(),
  status:                   varchar("status", { length: 16 }).notNull().default("reserved"),
  extensionRef:             text("extension_ref"),
  pronouncedOn:             date("pronounced_on"),
  overdueNotifiedOn:        date("overdue_notified_on"),
  ...audit,
});

export type LimitationClockRow = typeof limitationClock.$inferSelect;
export type DelayCondonationRow = typeof delayCondonation.$inferSelect;
export type SlaTrackerRow = typeof slaTracker.$inferSelect;
export type ReservedOrderRow = typeof reservedOrder.$inferSelect;

export const limitationSlaSchema = { limitationClock, delayCondonation, slaTracker, reservedOrder };
