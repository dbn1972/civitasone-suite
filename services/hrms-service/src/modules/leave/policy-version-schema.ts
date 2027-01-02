import { pgSchema, uuid, varchar, integer, boolean, timestamp, date, numeric, text } from "drizzle-orm/pg-core";

const leaveSchema = pgSchema("leave");

/** Migration 0275: effective-dated, maker-checked leave policy versions (one row per tenant + type code + effective_from). */
export const hrmsLeavePolicies = leaveSchema.table("hrms_leave_policies", {
  id:                       uuid("id").primaryKey().defaultRandom(),
  tenantId:                 uuid("tenant_id").notNull(),
  leaveTypeCode:            varchar("leave_type_code", { length: 16 }).notNull(),
  effectiveFrom:            date("effective_from", { mode: "string" }).notNull(),
  status:                   varchar("status", { length: 12 }).notNull().default("pending"),
  source:                   varchar("source", { length: 16 }).notNull().default("configured"),
  accrualFrequency:         varchar("accrual_frequency", { length: 12 }).notNull().default("none"),
  accrualPerPeriod:         numeric("accrual_per_period", { precision: 8, scale: 3 }).notNull().default("0"),
  accrualPerCompletedMonth: numeric("accrual_per_completed_month", { precision: 10, scale: 6 }).notNull().default("0"),
  maxDaysPerYear:           integer("max_days_per_year").notNull().default(0),
  maxAccumulation:          integer("max_accumulation").notNull().default(0),
  carryForward:             boolean("carry_forward").notNull().default(false),
  carryForwardCap:          integer("carry_forward_cap"),
  encashmentRule:           varchar("encashment_rule", { length: 16 }).notNull().default("none"),
  encashmentMaxDays:        integer("encashment_max_days").notNull().default(0),
  minServiceMonths:         integer("min_service_months").notNull().default(0),
  countMethod:              varchar("count_method", { length: 16 }).notNull().default("calendar"),
  maxContinuousDays:        integer("max_continuous_days").notNull().default(365),
  sandwichRule:             boolean("sandwich_rule").notNull().default(false),
  prefixSuffixRule:         boolean("prefix_suffix_rule").notNull().default(false),
  halfPayConversionRatio:   numeric("half_pay_conversion_ratio", { precision: 5, scale: 2 }),
  reason:                   text("reason"),
  requestedBy:              uuid("requested_by").notNull(),
  decidedBy:                uuid("decided_by"),
  decidedAt:                timestamp("decided_at", { withTimezone: true }),
  decisionNote:             text("decision_note"),
  createdAt:                timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:                timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:                uuid("created_by").notNull(),
  updatedBy:                uuid("updated_by").notNull(),
  version:                  integer("version").notNull().default(1),
});
export type LeavePolicyVersionRow = typeof hrmsLeavePolicies.$inferSelect;
