import { uuid, varchar, integer, bigint, numeric, jsonb, timestamp, date, text, boolean, primaryKey } from "drizzle-orm/pg-core";
import { pensionSchema } from "./schema.js";

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull(),
  updatedBy: uuid("updated_by").notNull(),
  version:   integer("version").notNull().default(1),
};

/** Migration 0276: one retirement case per employee, computed by case-engine.ts and sanctioned with maker-checker. */
export const hrmsPensionCases = pensionSchema.table("hrms_pension_cases", {
  id:                          uuid("id").primaryKey(),
  tenantId:                    uuid("tenant_id").notNull(),
  employeeId:                  uuid("employee_id").notNull(),
  retirementType:              varchar("retirement_type", { length: 16 }).notNull(),
  pensionScheme:               varchar("pension_scheme", { length: 8 }).notNull(),
  retirementDate:              date("retirement_date", { mode: "string" }).notNull(),
  dateOfJoining:               date("date_of_joining", { mode: "string" }).notNull(),
  dateOfBirth:                 date("date_of_birth", { mode: "string" }),
  lastBasicMinor:              bigint("last_basic_minor", { mode: "bigint" }).notNull().default(0n),
  daRatePct:                   numeric("da_rate_pct", { precision: 6, scale: 2 }).notNull().default("0"),
  nonQualifyingDays:           integer("non_qualifying_days").notNull().default(0),
  elBalanceDays:               integer("el_balance_days").notNull().default(0),
  elEncashmentCapDays:         integer("el_encashment_cap_days"),
  avgEmolumentsMinor:          bigint("avg_emoluments_minor", { mode: "bigint" }).notNull().default(0n),
  qualifyingHalfYears:         integer("qualifying_half_years").notNull().default(0),
  weightageHalfYears:          integer("weightage_half_years").notNull().default(0),
  qualifyingYears:             numeric("qualifying_years", { precision: 6, scale: 2 }).notNull().default("0"),
  eligible:                    boolean("eligible").notNull().default(false),
  ineligibleReason:            text("ineligible_reason"),
  monthlyPensionMinor:         bigint("monthly_pension_minor", { mode: "bigint" }).notNull().default(0n),
  commutePct:                  numeric("commute_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  commutedMonthlyMinor:        bigint("commuted_monthly_minor", { mode: "bigint" }).notNull().default(0n),
  commutedValueMinor:          bigint("commuted_value_minor", { mode: "bigint" }).notNull().default(0n),
  residualPensionMinor:        bigint("residual_pension_minor", { mode: "bigint" }).notNull().default(0n),
  commutationRestoreOn:        date("commutation_restore_on", { mode: "string" }),
  dcrgMinor:                   bigint("dcrg_minor", { mode: "bigint" }).notNull().default(0n),
  elEncashmentMinor:           bigint("el_encashment_minor", { mode: "bigint" }).notNull().default(0n),
  familyPensionNormalMinor:    bigint("family_pension_normal_minor", { mode: "bigint" }).notNull().default(0n),
  familyPensionEnhancedMinor:  bigint("family_pension_enhanced_minor", { mode: "bigint" }).notNull().default(0n),
  breakdown:                   jsonb("breakdown").notNull().default({}),
  status:                      varchar("status", { length: 20 }).notNull().default("computed"),
  proposedBy:                  uuid("proposed_by"),
  proposedAt:                  timestamp("proposed_at", { withTimezone: true }),
  sanctionedBy:                uuid("sanctioned_by"),
  sanctionedAt:                timestamp("sanctioned_at", { withTimezone: true }),
  decisionNote:                text("decision_note"),
  ppoNumber:                   varchar("ppo_number", { length: 32 }),
  ...audit,
});
export type PensionCaseRow = typeof hrmsPensionCases.$inferSelect;

export const hrmsPensionPpoCounters = pensionSchema.table("hrms_pension_ppo_counters", {
  tenantId: uuid("tenant_id").notNull(),
  year:     integer("year").notNull(),
  lastSeq:  integer("last_seq").notNull().default(0),
}, (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.year] }) }));

export const hrmsPensionPpo = pensionSchema.table("hrms_pension_ppo", {
  id:          uuid("id").primaryKey(),
  tenantId:    uuid("tenant_id").notNull(),
  caseId:      uuid("case_id").notNull(),
  employeeId:  uuid("employee_id").notNull(),
  ppoNumber:   varchar("ppo_number", { length: 32 }).notNull(),
  issuedOn:    date("issued_on", { mode: "string" }).notNull(),
  issuedBy:    uuid("issued_by").notNull(),
  revisionNo:  integer("revision_no").notNull().default(0),
  snapshot:    jsonb("snapshot").notNull().default({}),
  ...audit,
});
export type PensionPpoRow = typeof hrmsPensionPpo.$inferSelect;

export const hrmsPensionRevisions = pensionSchema.table("hrms_pension_revisions", {
  id:                    uuid("id").primaryKey(),
  tenantId:              uuid("tenant_id").notNull(),
  caseId:                uuid("case_id").notNull(),
  eventCode:             varchar("event_code", { length: 32 }).notNull(),
  effectiveFrom:         date("effective_from", { mode: "string" }).notNull(),
  fitmentFactorBps:      integer("fitment_factor_bps").notNull(),
  reason:                text("reason").notNull(),
  previousMonthlyMinor:  bigint("previous_monthly_minor", { mode: "bigint" }).notNull(),
  revisedMonthlyMinor:   bigint("revised_monthly_minor", { mode: "bigint" }).notNull(),
  previousResidualMinor: bigint("previous_residual_minor", { mode: "bigint" }).notNull(),
  revisedResidualMinor:  bigint("revised_residual_minor", { mode: "bigint" }).notNull(),
  status:                varchar("status", { length: 12 }).notNull().default("pending"),
  proposedBy:            uuid("proposed_by").notNull(),
  decidedBy:             uuid("decided_by"),
  decidedAt:             timestamp("decided_at", { withTimezone: true }),
  decisionNote:          text("decision_note"),
  ...audit,
});
export type PensionRevisionRow = typeof hrmsPensionRevisions.$inferSelect;

export const hrmsFamilyPensionAwards = pensionSchema.table("hrms_family_pension_awards", {
  id:                   uuid("id").primaryKey(),
  tenantId:             uuid("tenant_id").notNull(),
  employeeId:           uuid("employee_id").notNull(),
  caseId:               uuid("case_id"),
  beneficiaryName:      text("beneficiary_name").notNull(),
  relationship:         varchar("relationship", { length: 24 }).notNull(),
  deathDate:            date("death_date", { mode: "string" }).notNull(),
  deceasedDob:          date("deceased_dob", { mode: "string" }),
  lastBasicMinor:       bigint("last_basic_minor", { mode: "bigint" }).notNull(),
  enhancedMonthlyMinor: bigint("enhanced_monthly_minor", { mode: "bigint" }).notNull(),
  normalMonthlyMinor:   bigint("normal_monthly_minor", { mode: "bigint" }).notNull(),
  enhancedUntil:        date("enhanced_until", { mode: "string" }).notNull(),
  status:               varchar("status", { length: 12 }).notNull().default("pending"),
  proposedBy:           uuid("proposed_by").notNull(),
  decidedBy:            uuid("decided_by"),
  decidedAt:            timestamp("decided_at", { withTimezone: true }),
  decisionNote:         text("decision_note"),
  ...audit,
});
export type FamilyPensionAwardRow = typeof hrmsFamilyPensionAwards.$inferSelect;
