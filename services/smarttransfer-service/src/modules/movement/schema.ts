/**
 * SmartTransfer movement entities — Drizzle schema in Postgres schema `smarttransfer`. One owning service
 * for the movement entities only (D-ST-10): cycle, request, preference (+ item), draw, scenario, run,
 * assignment, order (+ sequence), relieving record, joining record, appeal, evidence. All cross-entity and
 * cross-service references are `by id` — NO cross-service FK (D-ST-10, docs/ARCHITECTURE.md §5).
 *
 * Columns verified 1:1 against migrations/0001_init.sql + 0003_transfer_lifecycle.sql.
 *
 * DELIBERATELY ABSENT (depend on PROPOSED decisions): solver output detail (D-ST-05), policy rule/citation
 * detail (D-ST-07), signing columns (D-ST-12), payroll/DDO/TA-DA columns (D-ST-13/14), dual-approval
 * override columns (D-ST-18). No money columns exist in this service.
 */
import { pgSchema, uuid, varchar, integer, jsonb, timestamp, boolean, date, text } from "drizzle-orm/pg-core";

export const stSchema = pgSchema("smarttransfer");

/** Standard audit/scope columns shared by every movement table. */
const base = {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  // D-ST-04: districts are org-unit / jurisdiction scopes, set from the server context (cycle) and inherited
  // by every child row — never from a client id. Nullable: a tenant-wide row carries no narrower scope.
  jurisdictionUnitId: uuid("jurisdiction_unit_id"),
  status: varchar("status", { length: 32 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull(),
  updatedBy: uuid("updated_by").notNull(),
  version: integer("version").notNull().default(1),
};

// ── Cycle ────────────────────────────────────────────────────────────────────
export const cycles = stSchema.table("cycles", {
  ...base,
  name: varchar("name", { length: 200 }).notNull(),
  movementTypeId: uuid("movement_type_id"),
  calendar: jsonb("calendar").$type<{ opensAt?: string; freezesAt?: string; closesAt?: string }>(),
});
export type CycleRow = typeof cycles.$inferSelect;
export type CycleInsert = typeof cycles.$inferInsert;

// ── Request ──────────────────────────────────────────────────────────────────
export interface RequestDetails {
  /** Workforce Core projection for the employee as of request time (caller-supplied until the snapshot lands, D-ST-16). */
  profile: {
    cadre: string;
    district: string;
    currentPostSince: string;
    disciplinaryHold: boolean;
    sourceOfficeId?: string | undefined;
    designation?: string | undefined;
  };
  target: { cadre?: string | undefined; district?: string | undefined; org?: string | undefined; postId?: string | undefined };
  terms?: { periodMonths?: number | undefined; lienRetained?: boolean | undefined; foreignServiceTermsRef?: string | undefined; cadreChangeConsent?: boolean | undefined };
  history: Array<{ status: string; at: string; by: string }>;
}
export interface Eligibility {
  eligible: boolean;
  reasons: string[];
  asOf: string;
  rulesVersion: string;
}
export const requests = stSchema.table("requests", {
  ...base,
  cycleId: uuid("cycle_id").notNull(),
  employeeId: uuid("employee_id").notNull(), // by id (Workforce Core)
  movementTypeId: uuid("movement_type_id"),
  movementKind: varchar("movement_kind", { length: 24 }).notNull().default("inter_district"),
  initiation: varchar("initiation", { length: 16 }).notNull().default("self"),
  reasonCode: varchar("reason_code", { length: 64 }),
  requiredAuthority: varchar("required_authority", { length: 32 }),
  details: jsonb("details").$type<RequestDetails>().notNull(),
  eligibility: jsonb("eligibility").$type<Eligibility>(),
});
export type RequestRow = typeof requests.$inferSelect;

// ── Preference (+ item) ───────────────────────────────────────────────────────
export const preferences = stSchema.table("preferences", {
  ...base,
  cycleId: uuid("cycle_id").notNull(),
  employeeId: uuid("employee_id").notNull(), // by id
  counselling: jsonb("counselling").$type<{ sessionOn: string; counsellorId: string; outcome: string; notes?: string }>(),
});
export type PreferenceRow = typeof preferences.$inferSelect;

export const preferenceItems = stSchema.table("preference_items", {
  ...base,
  preferenceId: uuid("preference_id").notNull(),
  postId: uuid("post_id").notNull(), // by id (Workforce Core)
  rank: integer("rank").notNull(),
});
export type PreferenceItemRow = typeof preferenceItems.$inferSelect;

// ── Draw (deterministic, auditable lottery for contested posts) ──────────────
export const draws = stSchema.table("draws", {
  ...base,
  cycleId: uuid("cycle_id").notNull(),
  postId: uuid("post_id").notNull(),
  vacancies: integer("vacancies").notNull(),
  seed: integer("seed").notNull(),
  algorithm: varchar("algorithm", { length: 48 }).notNull(),
  candidates: jsonb("candidates").$type<string[]>().notNull(),
  winners: jsonb("winners").$type<string[]>().notNull(),
  resultHash: varchar("result_hash", { length: 128 }).notNull(),
});
export type DrawRow = typeof draws.$inferSelect;

// ── Scenario ───────────────────────────────────────────────────────────────
export const scenarios = stSchema.table("scenarios", {
  ...base,
  cycleId: uuid("cycle_id").notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  /** `capacity`: vacancies per post id (OWNER DECISION: vacancy source until Workforce Core occupancy is wired). */
  params: jsonb("params").$type<{ capacity: Record<string, number> }>().notNull(),
});
export type ScenarioRow = typeof scenarios.$inferSelect;

// ── Run (allocation run) ─────────────────────────────────────────────────────
export const runs = stSchema.table("runs", {
  ...base,
  cycleId: uuid("cycle_id").notNull(),
  scenarioId: uuid("scenario_id"),
  snapshotId: uuid("snapshot_id"),
  seed: integer("seed"),
  result: jsonb("result").$type<{ outputHash: string; score: number; assigned: number; unassigned: number; solver: string }>(),
  errorCode: varchar("error_code", { length: 64 }),
});
export type RunRow = typeof runs.$inferSelect;

// ── Assignment (recommended assignment) ──────────────────────────────────────
export const assignments = stSchema.table("assignments", {
  ...base,
  runId: uuid("run_id").notNull(),
  employeeId: uuid("employee_id").notNull(), // by id
  postId: uuid("post_id").notNull(), // by id
  requestId: uuid("request_id"),
  rank: integer("rank"),
  source: varchar("source", { length: 16 }).notNull().default("solver"),
  overridden: boolean("overridden").notNull().default(false),
  overrideReason: varchar("override_reason", { length: 64 }),
});
export type AssignmentRow = typeof assignments.$inferSelect;

// ── Order (movement order) ───────────────────────────────────────────────────
export const orders = stSchema.table("orders", {
  ...base,
  assignmentId: uuid("assignment_id").notNull(),
  employeeId: uuid("employee_id").notNull(), // by id
  orderNumber: varchar("order_number", { length: 64 }),
  requestId: uuid("request_id"),
  postId: uuid("post_id"),
  movementKind: varchar("movement_kind", { length: 24 }),
  requiredAuthority: varchar("required_authority", { length: 32 }),
  effectiveDate: date("effective_date"),
  makerId: uuid("maker_id"),
  approvedBy: uuid("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  issuedAt: timestamp("issued_at", { withTimezone: true }),
  terms: jsonb("terms").$type<Record<string, unknown>>().notNull(),
  supersedesOrderId: uuid("supersedes_order_id"),
  reasonCode: varchar("reason_code", { length: 64 }),
  // NO signing columns (D-ST-12) — signing posture is a PROPOSED decision.
});
export type OrderRow = typeof orders.$inferSelect;

/** Order-number counter, one row per (tenant, scope = prefix + financial year). */
export const orderSequences = stSchema.table("order_sequences", {
  tenantId: uuid("tenant_id").notNull(),
  scope: varchar("scope", { length: 64 }).notNull(),
  lastValue: integer("last_value").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── Relieving record ─────────────────────────────────────────────────────────
export const relievingRecords = stSchema.table("relieving_records", {
  ...base,
  orderId: uuid("order_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  sourceOfficeId: uuid("source_office_id"),
  relievedOn: timestamp("relieved_on", { withTimezone: true }),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
});
export type RelievingRecordRow = typeof relievingRecords.$inferSelect;

// ── Joining record ───────────────────────────────────────────────────────────
export const joiningRecords = stSchema.table("joining_records", {
  ...base,
  orderId: uuid("order_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  destOfficeId: uuid("dest_office_id"),
  joinedOn: timestamp("joined_on", { withTimezone: true }),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
});
export type JoiningRecordRow = typeof joiningRecords.$inferSelect;

// ── Appeal (representation / appeal) ─────────────────────────────────────────
export const appeals = stSchema.table("appeals", {
  ...base,
  orderId: uuid("order_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  groundCode: varchar("ground_code", { length: 64 }),
  statement: text("statement"),
  outcome: varchar("outcome", { length: 16 }),
  reasonCode: varchar("reason_code", { length: 64 }),
  decidedBy: uuid("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  modifiedPostId: uuid("modified_post_id"),
  resultingOrderId: uuid("resulting_order_id"),
  // NO override/dual-approval columns (D-ST-18) — PROPOSED.
});
export type AppealRow = typeof appeals.$inferSelect;

// ── Evidence (decision evidence index) ───────────────────────────────────────
export const evidence = stSchema.table("evidence", {
  ...base,
  runId: uuid("run_id").notNull(),
  snapshotHash: varchar("snapshot_hash", { length: 128 }),
  policyPackHash: varchar("policy_pack_hash", { length: 128 }),
  details: jsonb("details").$type<Record<string, unknown>>().notNull(),
});
export type EvidenceRow = typeof evidence.$inferSelect;

/** All movement tables, for the drizzle db schema binding. */
export const schema = {
  cycles,
  requests,
  preferences,
  preferenceItems,
  draws,
  scenarios,
  runs,
  assignments,
  orders,
  orderSequences,
  relievingRecords,
  joiningRecords,
  appeals,
  evidence,
};
