import { uuid, varchar, integer, bigint, numeric, jsonb, timestamp, date, text, boolean } from "drizzle-orm/pg-core";
import { senioritySchema } from "./schema.js";

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull(),
  updatedBy: uuid("updated_by").notNull(),
  version:   integer("version").notNull().default(1),
};

/** Migration 0277: the date an officer entered their present grade (appointment / promotion); seniority ranks on it. */
export const hrmsGradeSeniority = senioritySchema.table("hrms_grade_seniority", {
  id:            uuid("id").primaryKey(),
  tenantId:      uuid("tenant_id").notNull(),
  employeeId:    uuid("employee_id").notNull(),
  designationId: uuid("designation_id").notNull(),
  seniorityDate: date("seniority_date", { mode: "string" }).notNull(),
  source:        varchar("source", { length: 16 }).notNull(),
  dpcCaseId:     uuid("dpc_case_id"),
  orderId:       uuid("order_id"),
  panelRank:     integer("panel_rank"),
  createdAt:     timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:     uuid("created_by").notNull(),
});

export const hrmsDpcCases = senioritySchema.table("hrms_dpc_cases", {
  id:                  uuid("id").primaryKey(),
  tenantId:            uuid("tenant_id").notNull(),
  vacancyYear:         varchar("vacancy_year", { length: 9 }).notNull(),
  departmentId:        uuid("department_id"),
  feederDesignationId: uuid("feeder_designation_id").notNull(),
  targetDesignationId: uuid("target_designation_id").notNull(),
  asOf:                date("as_of", { mode: "string" }).notNull(),
  vacancies:           integer("vacancies").notNull(),
  minQualifyingYears:  numeric("min_qualifying_years", { precision: 4, scale: 1 }).notNull(),
  aparBenchmarkGrade:  numeric("apar_benchmark_grade", { precision: 4, scale: 2 }).notNull(),
  aparYears:           integer("apar_years").notNull(),
  seniorityListId:     uuid("seniority_list_id"),
  status:              varchar("status", { length: 16 }).notNull().default("screened"),
  panelPreparedBy:     uuid("panel_prepared_by"),
  panelPreparedAt:     timestamp("panel_prepared_at", { withTimezone: true }),
  meetingDate:         date("meeting_date", { mode: "string" }),
  venue:               text("venue"),
  chairperson:         text("chairperson"),
  members:             jsonb("members").notNull().default([]),
  minutes:             text("minutes"),
  meetingRecordedBy:   uuid("meeting_recorded_by"),
  remarks:             text("remarks"),
  ...audit,
});
export type DpcCaseRow = typeof hrmsDpcCases.$inferSelect;

export const hrmsDpcCandidates = senioritySchema.table("hrms_dpc_candidates", {
  id:                    uuid("id").primaryKey(),
  tenantId:              uuid("tenant_id").notNull(),
  dpcCaseId:             uuid("dpc_case_id").notNull(),
  employeeId:            uuid("employee_id").notNull(),
  seniorityRank:         integer("seniority_rank").notNull(),
  dateInGrade:           date("date_in_grade", { mode: "string" }).notNull(),
  qualifyingYears:       numeric("qualifying_years", { precision: 5, scale: 2 }).notNull(),
  aparCount:             integer("apar_count").notNull().default(0),
  aparMinGrade:          numeric("apar_min_grade", { precision: 4, scale: 2 }),
  aparAvgGrade:          numeric("apar_avg_grade", { precision: 4, scale: 2 }),
  eligible:              boolean("eligible").notNull(),
  ineligibleReasons:     jsonb("ineligible_reasons").notNull().default([]),
  recommendation:        varchar("recommendation", { length: 10 }).notNull().default("pending"),
  recommendationRemarks: text("recommendation_remarks"),
  panelPosition:         integer("panel_position"),
  empanelled:            boolean("empanelled").notNull().default(false),
  createdAt:             timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export type DpcCandidateRow = typeof hrmsDpcCandidates.$inferSelect;

export const hrmsDpcPromotionOrders = senioritySchema.table("hrms_dpc_promotion_orders", {
  id:            uuid("id").primaryKey(),
  tenantId:      uuid("tenant_id").notNull(),
  dpcCaseId:     uuid("dpc_case_id").notNull(),
  employeeId:    uuid("employee_id").notNull(),
  fromDesigId:   uuid("from_desig_id").notNull(),
  toDesigId:     uuid("to_desig_id").notNull(),
  panelPosition: integer("panel_position").notNull(),
  orderRef:      varchar("order_ref", { length: 100 }).notNull(),
  effectiveDate: date("effective_date", { mode: "string" }).notNull(),
  newBasicMinor: bigint("new_basic_minor", { mode: "bigint" }),
  status:        varchar("status", { length: 12 }).notNull().default("proposed"),
  proposedBy:    uuid("proposed_by").notNull(),
  decidedBy:     uuid("decided_by"),
  decidedAt:     timestamp("decided_at", { withTimezone: true }),
  decisionNote:  text("decision_note"),
  promotionId:   uuid("promotion_id"),
  ...audit,
});
export type DpcOrderRow = typeof hrmsDpcPromotionOrders.$inferSelect;
