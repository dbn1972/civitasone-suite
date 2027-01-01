/**
 * adjournment — Drizzle table definition (mirrors migrations/0035_court_adjournment.sql
 * column-for-column). One table in the `court` PG schema: adjournment (§20).
 * Money: cost_imposed_minor is BigInt PAISE (`mode: "bigint"`), never a float.
 */
import { pgSchema, uuid, text, integer, date, varchar, timestamp, boolean, bigint } from "drizzle-orm/pg-core";

export const courtSchema = pgSchema("court");

export const adjournment = courtSchema.table("adjournment", {
  id:                       uuid("id").primaryKey().defaultRandom(),
  tenantId:                 uuid("tenant_id").notNull(),
  caseId:                   uuid("case_id").notNull(),
  hearingId:                uuid("hearing_id").notNull(),
  hearingDate:              date("hearing_date"),
  requestedByKind:          varchar("requested_by_kind", { length: 32 }).notNull(),
  requestingPartyId:        uuid("requesting_party_id"),
  requestedByActor:         uuid("requested_by_actor").notNull(),
  reason:                   text("reason").notNull(),
  supportingDocRef:         text("supporting_doc_ref"),
  delayAttribution:         varchar("delay_attribution", { length: 16 }).notNull(),
  previousAdjournmentCount: integer("previous_adjournment_count").notNull().default(0),
  requestDate:              date("request_date").notNull(),
  status:                   varchar("status", { length: 16 }).notNull().default("requested"),
  decidedBy:                uuid("decided_by"),
  decidedAt:                timestamp("decided_at", { withTimezone: true }),
  costImposedMinor:         bigint("cost_imposed_minor", { mode: "bigint" }).notNull().default(0n),
  nextHearingDate:          date("next_hearing_date"),
  officerRemarks:           text("officer_remarks"),
  delayDays:                integer("delay_days"),
  slaTargetDate:            date("sla_target_date"),
  slaBreachProjected:       boolean("sla_breach_projected").notNull().default(false),
  limitationDueDate:        date("limitation_due_date"),
  limitationAtRisk:         boolean("limitation_at_risk").notNull().default(false),
  alertFlags:               text("alert_flags").array().notNull().default([]),
  createdAt:                timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:                timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:                uuid("created_by"),
  updatedBy:                uuid("updated_by"),
  version:                  integer("version").notNull().default(1),
});

export type AdjournmentRow = typeof adjournment.$inferSelect;
export type AdjournmentInsert = typeof adjournment.$inferInsert;

export const adjournmentSchema = { adjournment };
