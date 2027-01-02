/**
 * case-allocation — Drizzle table definitions (mirror migrations/0038_court_allocation.sql
 * column-for-column). Five tables in the `court` PG schema. Officers/courts/benches/cases are
 * referenced by id only (no FKs).
 */
import { pgSchema, uuid, integer, varchar, text, timestamp, boolean, bigint, jsonb } from "drizzle-orm/pg-core";

export const courtSchema = pgSchema("court");

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  version:   integer("version").notNull().default(1),
};

export const courtCaseAllocation = courtSchema.table("court_case_allocation", {
  id:               uuid("id").primaryKey().defaultRandom(),
  tenantId:         uuid("tenant_id").notNull(),
  caseId:           uuid("case_id").notNull(),
  method:           varchar("method", { length: 32 }).notNull(),
  status:           varchar("status", { length: 20 }).notNull().default("allocated"),
  courtId:          uuid("court_id"),
  benchId:          uuid("bench_id"),
  officerId:        uuid("officer_id").notNull(),
  allocatedBy:      uuid("allocated_by"),
  allocatedAt:      timestamp("allocated_at", { withTimezone: true }).notNull().defaultNow(),
  approvedBy:       uuid("approved_by"),
  approvedAt:       timestamp("approved_at", { withTimezone: true }),
  supersedesId:     uuid("supersedes_id"),
  supersededReason: varchar("superseded_reason", { length: 16 }),
  orderRef:         varchar("order_ref", { length: 200 }),
  reason:           text("reason"),
  lastDecisionId:   uuid("last_decision_id"),
  ...audit,
});

export const courtAllocationDecision = courtSchema.table("court_allocation_decision", {
  id:              uuid("id").primaryKey().defaultRandom(),
  tenantId:        uuid("tenant_id").notNull(),
  caseId:          uuid("case_id").notNull(),
  allocationId:    uuid("allocation_id").notNull(),
  caseSeq:         integer("case_seq").notNull(),
  kind:            varchar("kind", { length: 12 }).notNull(),
  method:          varchar("method", { length: 32 }).notNull(),
  inputs:          jsonb("inputs").notNull(),
  evaluation:      jsonb("evaluation").notNull().default([]),
  seed:            varchar("seed", { length: 64 }),
  drawIndex:       integer("draw_index"),
  drawDigest:      varchar("draw_digest", { length: 64 }),
  sequenceValue:   bigint("sequence_value", { mode: "number" }),
  chosenOfficerId: uuid("chosen_officer_id"),
  chosenCourtId:   uuid("chosen_court_id"),
  chosenBenchId:   uuid("chosen_bench_id"),
  rationale:       text("rationale").notNull(),
  decidedBy:       uuid("decided_by").notNull(),
  decidedAt:       timestamp("decided_at", { withTimezone: true }).notNull(),
  prevHash:        varchar("prev_hash", { length: 64 }).notNull(),
  decisionHash:    varchar("decision_hash", { length: 64 }).notNull(),
  createdAt:       timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const courtAllocationSequence = courtSchema.table("court_allocation_sequence", {
  id:        uuid("id").primaryKey().defaultRandom(),
  tenantId:  uuid("tenant_id").notNull(),
  poolKey:   varchar("pool_key", { length: 200 }).notNull(),
  counter:   bigint("counter", { mode: "number" }).notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const courtAllocationRecusal = courtSchema.table("court_allocation_recusal", {
  id:             uuid("id").primaryKey().defaultRandom(),
  tenantId:       uuid("tenant_id").notNull(),
  caseId:         uuid("case_id").notNull(),
  allocationId:   uuid("allocation_id").notNull(),
  officerId:      uuid("officer_id").notNull(),
  reason:         text("reason").notNull(),
  declaredBy:     uuid("declared_by").notNull(),
  declaredAt:     timestamp("declared_at", { withTimezone: true }).notNull().defaultNow(),
  reallocationId: uuid("reallocation_id"),
  createdAt:      timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const courtConflictRule = courtSchema.table("court_conflict_rule", {
  id:          uuid("id").primaryKey().defaultRandom(),
  tenantId:    uuid("tenant_id").notNull(),
  officerId:   uuid("officer_id").notNull(),
  subjectKind: varchar("subject_kind", { length: 12 }).notNull(),
  subjectRef:  uuid("subject_ref").notNull(),
  reason:      text("reason").notNull(),
  active:      boolean("active").notNull().default(true),
  ...audit,
});

export type AllocationRow = typeof courtCaseAllocation.$inferSelect;
export type DecisionRow = typeof courtAllocationDecision.$inferSelect;
export type RecusalRow = typeof courtAllocationRecusal.$inferSelect;
export type ConflictRuleRow = typeof courtConflictRule.$inferSelect;

export const caseAllocationSchema = {
  courtCaseAllocation, courtAllocationDecision, courtAllocationSequence, courtAllocationRecusal, courtConflictRule,
};
