/**
 * court-mediation — Drizzle table definitions (mirror migrations/0037_court_mediation.sql
 * column-for-column). Four tables in the `court` PG schema.
 *
 * Money: settlement_amount_minor is BigInt PAISE (`mode: "bigint"`), never a float.
 */
import { pgSchema, uuid, integer, date, varchar, text, timestamp, boolean, bigint } from "drizzle-orm/pg-core";

export const courtSchema = pgSchema("court");

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  version:   integer("version").notNull().default(1),
};

export const courtMediation = courtSchema.table("court_mediation", {
  id:                    uuid("id").primaryKey().defaultRandom(),
  tenantId:              uuid("tenant_id").notNull(),
  caseId:                uuid("case_id").notNull(),
  referredBy:            uuid("referred_by").notNull(),
  referralDate:          date("referral_date").notNull(),
  referralReason:        varchar("referral_reason", { length: 1000 }).notNull(),
  referralMode:          varchar("referral_mode", { length: 24 }).notNull().default("court_referred"),
  status:                varchar("status", { length: 24 }).notNull().default("referred"),
  mediatorRefType:       varchar("mediator_ref_type", { length: 20 }),
  mediatorRefId:         uuid("mediator_ref_id"),
  mediatorActorId:       uuid("mediator_actor_id"),
  mediatorName:          varchar("mediator_name", { length: 200 }),
  mediatorAssignedAt:    timestamp("mediator_assigned_at", { withTimezone: true }),
  settlementSummary:     varchar("settlement_summary", { length: 2000 }),
  settlementAmountMinor: bigint("settlement_amount_minor", { mode: "bigint" }),
  settlementDate:        date("settlement_date"),
  failureReasonCode:     varchar("failure_reason_code", { length: 32 }),
  outcomeRecordedAt:     timestamp("outcome_recorded_at", { withTimezone: true }),
  lokAdalatRef:          varchar("lok_adalat_ref", { length: 100 }),
  compromiseReferredAt:  timestamp("compromise_referred_at", { withTimezone: true }),
  returnedAt:            timestamp("returned_at", { withTimezone: true }),
  ...audit,
});

export const courtMediationConsent = courtSchema.table("court_mediation_consent", {
  id:           uuid("id").primaryKey().defaultRandom(),
  tenantId:     uuid("tenant_id").notNull(),
  mediationId:  uuid("mediation_id").notNull(),
  partyId:      uuid("party_id").notNull(),
  partyActorId: uuid("party_actor_id"),
  decision:     varchar("decision", { length: 12 }).notNull(),
  decidedOn:    date("decided_on").notNull(),
  ...audit,
});

export const courtMediationSession = courtSchema.table("court_mediation_session", {
  id:               uuid("id").primaryKey().defaultRandom(),
  tenantId:         uuid("tenant_id").notNull(),
  mediationId:      uuid("mediation_id").notNull(),
  sessionNo:        integer("session_no").notNull(),
  sessionDate:      date("session_date").notNull(),
  mode:             varchar("mode", { length: 10 }).notNull(),
  locationRef:      varchar("location_ref", { length: 200 }),
  status:           varchar("status", { length: 12 }).notNull().default("scheduled"),
  attendedPartyIds: uuid("attended_party_ids").array().notNull().default([]),
  mediatorAttended: boolean("mediator_attended").notNull().default(false),
  outcome:          varchar("outcome", { length: 12 }),
  ...audit,
});

export const courtMediationNote = courtSchema.table("court_mediation_note", {
  id:            uuid("id").primaryKey().defaultRandom(),
  tenantId:      uuid("tenant_id").notNull(),
  mediationId:   uuid("mediation_id").notNull(),
  sessionId:     uuid("session_id"),
  authorActorId: uuid("author_actor_id").notNull(),
  visibility:    varchar("visibility", { length: 20 }).notNull().default("mediator_only"),
  /** CIPHERTEXT (encryptPii). Plaintext never reaches the queue, DLQ, outbox, audit or the DB. */
  bodyEnc:       text("body_enc").notNull(),
  ...audit,
});

export type MediationRow = typeof courtMediation.$inferSelect;
export type ConsentRow = typeof courtMediationConsent.$inferSelect;
export type SessionRow = typeof courtMediationSession.$inferSelect;
export type NoteRow = typeof courtMediationNote.$inferSelect;

export const courtMediationSchema = { courtMediation, courtMediationConsent, courtMediationSession, courtMediationNote };
