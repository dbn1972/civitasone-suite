/**
 * Shared constants/helpers for the HR audit log page (GAP-HR-AUDIT-LOG-05/07/08).
 */

/**
 * `service` values whose audit events belong in the HR audit log. Every
 * hrms-service and payroll-service audit consumer writes its own name into
 * the event payload (`payload.service`); audit-service filters on it
 * (GET /audit/events?service=). Before this the page listed every event in
 * the tenant regardless of which service emitted it (the old `resourceType`
 * param was silently ignored by the backend).
 */
export const HR_AUDIT_SERVICES = ["hrms", "payroll"] as const;

/**
 * Canonical `payload.resourceType` values emitted by hrms-service and
 * payroll-service audit events (derived from both producer call forms -- `resourceType: "x"` literals and positional
 * `audit(...)`/`emitAudit(...)` args; auditResource.test.ts fails if this list drifts). Drives the resource-type filter.
 */
export const HR_AUDIT_RESOURCE_TYPES = [
  "advance", // payroll govt-advances audit (#2872)
  "advance_type", // payroll advance-type admin audit (#2872)
  "claim_rule", // payroll claim-rule admin audit (#2872)
  "dpc_case", // hrms DPC promotion audit (#2873)
  "family_pension_award", // hrms family pension audit (#2873)
  "leave_policy_version", // hrms effective-dated leave policy audit (#2873)
  "pension_case", // hrms pension processing audit (#2873)
  "ai_prediction",
  "ai_recommendation", // hrms ai-fraud f3-consumer audit.event.record (#2323)
  "announcement",
  "apar",
  "application",
  "application_fee",
  "appraisal",
  "attendance",
  "attendance_lock",
  "attendance_regularisation",
  "board_decision_intake",
  "bulk_import",
  "candidate_resume",
  "claim",
  "comp_off", // comp-off-consumer audit (#2280)
  "contract",
  "contract_renewal",
  "contract_renewal_bulk",
  "dashboard",
  "dearness_allowance_rates", // payroll da-rate-seed (uat_standard_da) audit
  "deputation",
  "device",
  "device_policy",
  "disciplinary_case",
  "disciplinary_case_list",
  "dsc_config",
  "employee",
  "employee_competency",
  "employee_import_batch",
  "exemption_ceiling",
  "expense_claim",
  "face_config",
  "face_verification",
  "fnf_settlement",
  "fraud_alert",
  "fraud_scan",
  "geo_attendance",
  "geo_attendance_reportees",
  "gpf",
  "grade_band", // S8-G4 private grade bands (hrms grade-bands consumer)
  "gratuity",
  "grievance",
  "holiday",
  "icc_complaint",
  "icc_hearing",
  "id_card",
  "jd_template",
  "job_opening",
  "kudos",
  "leave_alloc",
  "leave_app",
  "leave_application",
  "leave_special",
  "leave_tenant_config", // GAP-HR-LEAVE-APPLY-05
  "leave_custom_rules_switch", // hrms leave type-admin consumer (custom-rules switch)
  "leave_type",
  "loan",
  "loan_ceiling", // GAP-PAYROLL-LOANS-06 tenant loan ceilings
  "ltc_exemption",
  "manpower_plan",
  "policy_setting", // fin-hr-02 (wfh_eligibility / apar_deadlines / dashboard_scope)
  "shift", // GAP-HR-SHIFTS-01
  "manpower_requisition",
  "medical_claim",
  "medical_employee_record", // #2150 hrms medical audit
  "medical_insurance", // hrms medical insurance-consumer PII reveal audit
  "nomination",
  "onboarding",
  "orgchart",
  "outsourced_contract",
  "pay_matrix",
  "payroll_arrear",
  "payroll_bonus",
  "payroll_correction",
  "payroll_costing_rule",
  "payroll_ddo",
  "payroll_flex_election",
  "payroll_flex_plan",
  "payroll_input",
  "payroll_off_cycle_run",
  "payroll_opening_ytd", // b19-pay opening YTD (enter / approve) audit
  "payroll_pay_group",
  "payroll_pay_group_member",
  "payroll_pay_group_settings",
  "payroll_pensioner",
  "payroll_reimbursement",
  "payroll_run",
  "payroll_salary_revision",
  "payroll_settings",
  "payroll_state_rules",
  "payroll_structure",
  "pension",
  "perquisite_component",
  "profile_photo",
  "promotion",
  "recruitment",
  "report",
  "roster",
  "rti_request",
  "sanctioned_post",
  "scheduler",
  "screening_override",
  "seniority_list",
  "separation",
  "service_book",
  "social_feed_birthdays", // GAP-HR-SOCIAL-FEED-01 (DPDP): audit-on-read when a feed response disclosed birthday entries
  "sponsor_bank_config",
  "statutory_ecr",
  "statutory_return",
  "tax_declaration",
  "tds_challan",
  "training",
  "transfer",
  "travel_request",
  "vigilance_case_list",
  "visiting_card",
  "work_summary_list",
  "workforce_plan",
  // Added to match what hrms-service/payroll-service now emit (drift guard: auditResource.test.ts).
  "allowance_rule_config",
  "assessment_certificate",
  "bonus_rule_config",
  "disbursement_transfer",
  "gratuity_rule_config",
  "hrms_suspension",
  "job_opening_advertisement",
  "pay_profile",
  "payroll_arrear_policy",
  "payroll_letterhead",
  "payroll_pt_slab_version",
  "payroll_register",
  "payroll_run_suspension",
  "payroll_slip",
  "payroll_tax_proof",
  "payroll_tax_proof_settings",
  "recruitment_edition_policy",
  "recruitment_settings",
  "workforce_core", // ST-M01-08 backfill/mapping tool
  "posting", // ST-M01-09 applyPosting consumer (hrms-service)
  "posting_history", // ST-M01-11 payroll posting-history consumer
  "learning_enrollment", // W1 SF-16 learning enrolment read / enrol-on-behalf audit
  "department", // GAP-HR-DEPARTMENTS-02 department delete (employee F3 consumer)
  "designation", // GAP-HR-DESIGNATIONS-02 designation delete (employee F3 consumer)
  "payroll_employee_pf_wage_basis", // S8 PF wage-basis change request / approve / reject (payroll statutory-seams consumer)
  "payroll_s8_change_request", // S8 statutory-seams change-request decision refused / rejected
  "payroll_statutory_seams", // S8 LWF / ESI-period flag request / approve (payroll statutory-seams consumer)
  "payroll_ctc_template", // S8-G1/G2 pay-components consumer: CTC template create
  "payroll_component", // S8-G2 pay-components consumer: component create/update/(de)activate
  "contract_config", // S8-G5 per-tenant contract config update (f3-consumer) and projection reconcile
] as const;

/** Detail-page route per resource type, for the types that have one keyed by the audited id. */
const RESOURCE_HREF: Record<string, (id: string) => string> = {
  employee: (id) => `/hr/employees/${encodeURIComponent(id)}`,
  disciplinary_case: (id) => `/hr/disciplinary/${encodeURIComponent(id)}`,
};

/** Link target for an audit row's resource, or undefined when there is no known detail page. */
export function resourceHref(type: string | undefined, id: string | undefined): string | undefined {
  if (!type || !id) return undefined;
  return RESOURCE_HREF[type]?.(id);
}

/** "Type · id" display text (CSV export carries the id); "" parts are dropped. */
export function resourceLabel(type: string | undefined, id: string | undefined, humanize: (s: string) => string): string | null {
  if (type && id) return `${humanize(type)} · ${id}`;
  if (id) return id;
  if (type) return humanize(type);
  return null;
}

/**
 * Start of the range the HR audit log asks for when the auditor has not picked
 * a From date: the epoch, i.e. the whole trail. audit-service otherwise
 * defaults a missing `from` to "now minus 7 days" (GAP-HR-AUDIT-LOG-04).
 */
export const HR_AUDIT_ALL_TIME_FROM = "1970-01-01T00:00:00.000Z";

/**
 * The most events one CSV export will contain. Mirrors audit-service's
 * EXPORT_MAX_ROWS default (50,000, exports/validators.ts), which stays the
 * authority -- it answers 413 above its cap. Used here only to explain the
 * limit instead of offering a download that would be refused.
 */
export const AUDIT_EXPORT_MAX_ROWS = 50_000;
