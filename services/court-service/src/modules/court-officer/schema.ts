/**
 * court-officer — Drizzle table definitions (mirror migrations/0033_court_officer_mapping.sql
 * column-for-column). Two tables in the `court` PG schema.
 */
import { pgSchema, uuid, integer, date, varchar, timestamp, jsonb } from "drizzle-orm/pg-core";

export const courtSchema = pgSchema("court");

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  version:   integer("version").notNull().default(1),
};

/** Officer / staff master (§8.1). Soft-deactivate only — never deleted. */
export const courtOfficer = courtSchema.table("court_officer", {
  id:          uuid("id").primaryKey().defaultRandom(),
  tenantId:    uuid("tenant_id").notNull(),
  officerCode: varchar("officer_code", { length: 64 }).notNull(),
  fullName:    varchar("full_name", { length: 200 }).notNull(),
  /** designation code — validated against the `officer_designation` config namespace (§47). */
  designation: varchar("designation", { length: 64 }).notNull(),
  userId:      uuid("user_id"),
  employeeRef: varchar("employee_ref", { length: 64 }),
  email:       varchar("email", { length: 200 }),
  phone:       varchar("phone", { length: 32 }),
  dscRef:      varchar("dsc_ref", { length: 128 }),
  status:      varchar("status", { length: 16 }).notNull().default("active"),
  activeFrom:  date("active_from"),
  activeTo:    date("active_to"),
  ...audit,
});

/** Temporal officer→court mapping (§8.2). APPEND-ONLY history: closed by setting effective_to/ended_*. */
export const courtOfficerAssignment = courtSchema.table("court_officer_assignment", {
  id:                         uuid("id").primaryKey().defaultRandom(),
  tenantId:                   uuid("tenant_id").notNull(),
  officerId:                  uuid("officer_id").notNull(),
  courtId:                    uuid("court_id").notNull(),
  designation:                varchar("designation", { length: 64 }).notNull(),
  assignmentType:             varchar("assignment_type", { length: 24 }).notNull().default("regular"),
  effectiveFrom:              date("effective_from").notNull(),
  effectiveTo:                date("effective_to"),
  endedAt:                    timestamp("ended_at", { withTimezone: true }),
  endedBy:                    uuid("ended_by"),
  endReason:                  varchar("end_reason", { length: 16 }),
  predecessorAssignmentId:    uuid("predecessor_assignment_id"),
  substituteForAssignmentId:  uuid("substitute_for_assignment_id"),
  substituteForOfficerId:     uuid("substitute_for_officer_id"),
  delegatedByOfficerId:       uuid("delegated_by_officer_id"),
  reason:                     varchar("reason", { length: 200 }),
  dscRef:                     varchar("dsc_ref", { length: 128 }),
  jurisdiction:               jsonb("jurisdiction").$type<Record<string, unknown>>(),
  allocationRulesRef:         varchar("allocation_rules_ref", { length: 128 }),
  workloadLimit:              integer("workload_limit"),
  authorisationOrderRef:      varchar("authorisation_order_ref", { length: 128 }),
  authorisationOrderDate:     date("authorisation_order_date"),
  ...audit,
});

export type OfficerRow = typeof courtOfficer.$inferSelect;
export type AssignmentRow = typeof courtOfficerAssignment.$inferSelect;

export const courtOfficerSchema = { courtOfficer, courtOfficerAssignment };
