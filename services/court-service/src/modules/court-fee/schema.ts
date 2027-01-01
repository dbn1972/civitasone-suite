/**
 * court-fee — Drizzle table definitions (mirror migrations/0036_court_fee.sql column-for-column).
 * Five tables in the `court` PG schema. ALL MONEY columns are `bigint({ mode: "bigint" })`
 * = whole PAISE, surfacing in JS as native `bigint` (never `number`, never float/numeric).
 */
import { pgSchema, uuid, integer, date, varchar, timestamp, boolean, bigint, jsonb } from "drizzle-orm/pg-core";

export const courtSchema = pgSchema("court");

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  version:   integer("version").notNull().default(1),
};
const paise = (name: string) => bigint(name, { mode: "bigint" });

export const courtFeeSchedule = courtSchema.table("court_fee_schedule", {
  id:            uuid("id").primaryKey().defaultRandom(),
  tenantId:      uuid("tenant_id").notNull(),
  feeType:       varchar("fee_type", { length: 16 }).notNull(),
  caseType:      varchar("case_type", { length: 64 }),
  courtId:       uuid("court_id"),
  action:        varchar("action", { length: 64 }),
  label:         varchar("label", { length: 200 }).notNull(),
  calcMethod:    varchar("calc_method", { length: 16 }).notNull().default("flat"),
  baseMinor:     paise("base_minor").notNull().default(0n),
  unitMinor:     paise("unit_minor").notNull().default(0n),
  rateBps:       integer("rate_bps").notNull().default(0),
  minMinor:      paise("min_minor").notNull().default(0n),
  maxMinor:      paise("max_minor"),
  effectiveFrom: date("effective_from").notNull(),
  effectiveTo:   date("effective_to"),
  active:        boolean("active").notNull().default(true),
  ...audit,
});

export const courtFeeAssessment = courtSchema.table("court_fee_assessment", {
  id:              uuid("id").primaryKey().defaultRandom(),
  tenantId:        uuid("tenant_id").notNull(),
  caseId:          uuid("case_id"),
  refType:         varchar("ref_type", { length: 24 }).notNull().default("other"),
  refId:           uuid("ref_id"),
  feeType:         varchar("fee_type", { length: 16 }).notNull(),
  caseType:        varchar("case_type", { length: 64 }),
  courtId:         uuid("court_id"),
  action:          varchar("action", { length: 64 }),
  scheduleId:      uuid("schedule_id").notNull(),
  quantity:        integer("quantity").notNull().default(1),
  claimValueMinor: paise("claim_value_minor"),
  asOf:            date("as_of").notNull(),
  grossMinor:      paise("gross_minor").notNull(),
  exemptionMinor:  paise("exemption_minor").notNull().default(0n),
  waiverMinor:     paise("waiver_minor").notNull().default(0n),
  netMinor:        paise("net_minor").notNull(),
  paidMinor:       paise("paid_minor").notNull().default(0n),
  refundedMinor:   paise("refunded_minor").notNull().default(0n),
  status:          varchar("status", { length: 16 }).notNull().default("assessed"),
  breakdown:       jsonb("breakdown").notNull().default({}),
  ...audit,
});

export const courtFeeAdjustment = courtSchema.table("court_fee_adjustment", {
  id:              uuid("id").primaryKey().defaultRandom(),
  tenantId:        uuid("tenant_id").notNull(),
  assessmentId:    uuid("assessment_id").notNull(),
  paymentId:       uuid("payment_id"),
  kind:            varchar("kind", { length: 16 }).notNull(),
  basis:           varchar("basis", { length: 64 }).notNull(),
  amountMinor:     paise("amount_minor"),
  approvedMinor:   paise("approved_minor"),
  reason:          varchar("reason", { length: 1000 }).notNull(),
  status:          varchar("status", { length: 16 }).notNull().default("requested"),
  requestedBy:     uuid("requested_by").notNull(),
  decidedBy:       uuid("decided_by"),
  decidedAt:       timestamp("decided_at", { withTimezone: true }),
  decisionRemarks: varchar("decision_remarks", { length: 1000 }),
  ...audit,
});

export const courtFeePayment = courtSchema.table("court_fee_payment", {
  id:                   uuid("id").primaryKey().defaultRandom(),
  tenantId:             uuid("tenant_id").notNull(),
  assessmentId:         uuid("assessment_id").notNull(),
  amountMinor:          paise("amount_minor").notNull(),
  refundedMinor:        paise("refunded_minor").notNull().default(0n),
  mode:                 varchar("mode", { length: 16 }).notNull(),
  paymentRef:           varchar("payment_ref", { length: 128 }).notNull(),
  treasuryRef:          varchar("treasury_ref", { length: 128 }),
  paidAt:               timestamp("paid_at", { withTimezone: true }).notNull(),
  receiptNo:            varchar("receipt_no", { length: 32 }).notNull(),
  receiptIssuedAt:      timestamp("receipt_issued_at", { withTimezone: true }).notNull().defaultNow(),
  status:               varchar("status", { length: 16 }).notNull().default("received"),
  reconciliationStatus: varchar("reconciliation_status", { length: 16 }).notNull().default("pending"),
  statementMinor:       paise("statement_minor"),
  reconciledAt:         timestamp("reconciled_at", { withTimezone: true }),
  reconciledBy:         uuid("reconciled_by"),
  ...audit,
});

export const courtFeeReceiptCounter = courtSchema.table("court_fee_receipt_counter", {
  id:         uuid("id").primaryKey().defaultRandom(),
  tenantId:   uuid("tenant_id").notNull(),
  fiscalYear: varchar("fiscal_year", { length: 7 }).notNull(),
  lastSeq:    integer("last_seq").notNull().default(0),
  updatedAt:  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type FeeScheduleRow = typeof courtFeeSchedule.$inferSelect;
export type FeeAssessmentRow = typeof courtFeeAssessment.$inferSelect;
export type FeeAdjustmentRow = typeof courtFeeAdjustment.$inferSelect;
export type FeePaymentRow = typeof courtFeePayment.$inferSelect;

export const courtFeeSchema = { courtFeeSchedule, courtFeeAssessment, courtFeeAdjustment, courtFeePayment, courtFeeReceiptCounter };
