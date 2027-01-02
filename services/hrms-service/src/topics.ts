export const COMMANDS = {
  employeeCreate:       "hrms.employee.create",
  // GAP-HR-EMPLOYEES-IMPORT-02: POST /v1/hrms/employees/bulk is CQRS -- the route only validates and publishes
  // these; bulk-import/consumer.ts records the batch + its pending rows (one transaction) and then fans the
  // per-employee hrms.employee.create commands out. _notQueued is the route's "the rest never made it onto the
  // queue" compensation, so a half-published batch ends 'completed' with named failures, not 'processing' forever.
  employeeBulkImportRecord:    "hrms.employee.bulk_import.record",
  employeeBulkImportNotQueued: "hrms.employee.bulk_import.not_queued",
  employeeConfirm:      "hrms.employee.confirm",
  // GAP-HR-CONFIRMATION-05: probation-extension audit record.
  employeeProbationExtend: "hrms.employee.probation.extend",
  // GAP-HR-CONFIRMATION-01: the reporting manager's confirmation recommendation.
  employeeConfirmationRecommend: "hrms.employee.confirmation_recommend",
  employeeTransfer:     "hrms.employee.transfer",
  employeeTransferSubmitApproval: "hrms.employee.transfer.submit_approval",
  employeePromotionSubmitApproval: "hrms.employee.promotion.submit_approval",
  disciplinarySubmitApproval: "hrms.disciplinary.submit_approval",
  // GAP-HR-DISCIPLINARY-DETAIL-01: DPDP audit-on-read for the per-case
  // detail GET — published (fire-and-forget) from the route, recorded to
  // the audit outbox by disciplinary/consumer.ts, same async CQRS shape as
  // GAP-HR-MEDICAL-01's medicalClaimsListRead (routes must not write to
  // Postgres directly; see f3-leftover-hrms-cqrs.test.ts).
  disciplinaryCaseViewed: "hrms.disciplinary_case.viewed",
  employeeSeparate:     "hrms.employee.separate",
  employeeUpdate:       "hrms.employee.update",
  leaveTypeCreate:      "hrms.leave_type.create",
  // S8-G3: organisation-defined leave types (modules/leave/type-admin-*.ts)
  leaveTypeUpdate:        "hrms.leave_type.update",
  leaveTypeChangeRequest: "hrms.leave_type.change_request",
  leaveTypeChangeDecide:  "hrms.leave_type.change_decide",
  leaveTypeReactivate:    "hrms.leave_type.reactivate",
  leaveCustomRulesSet:    "hrms.leave.custom_rules.set",
  // Effective-dated leave policy versions (modules/leave/policy-version-*.ts): maker proposes, a different admin decides.
  leavePolicyVersionPropose: "hrms.leave_policy_version.propose",
  leavePolicyVersionDecide:  "hrms.leave_policy_version.decide",
  leaveAllocate:        "hrms.leave.allocate",
  leaveApply:           "hrms.leave.apply",
  leaveApprove:         "hrms.leave.approve",
  leaveReject:          "hrms.leave.reject",
  attendanceMark:       "hrms.attendance.mark",
  regularisationCreate: "hrms.attendance.regularisation.create",
  // DEF-AT-001: payroll cut-off / attendance period lock (locks or re-opens a month)
  attendanceLockPeriod:   "hrms.attendance.period.lock",
  attendanceUnlockPeriod: "hrms.attendance.period.unlock",
  appraisalCreate:      "hrms.appraisal.create",
  appraisalAdvanceStage: "hrms.appraisal.advance_stage",
  jobCreate:            "hrms.job.create",
  // GAP-RECRUITMENT-NEW-06: per-tenant edition policy (requisition-first vacancy creation).
  recruitmentPolicySet: "hrms.recruitment_policy.set",
  jdTemplateCreate:     "hrms.jd_template.create",
  jdTemplateUpdate:     "hrms.jd_template.update",
  jdTemplateArchive:    "hrms.jd_template.archive",
  applicationCreate:    "hrms.application.create",
  applicationOffer:     "hrms.application.offer",
  applicationHire:      "hrms.application.hire",
  trainingCreate:       "hrms.training.create",
  nominationCreate:     "hrms.nomination.create",

  // lifecycle
  lifecycleConfirm:     "hrms.lifecycle.confirm",
  lifecycleSeparate:    "hrms.lifecycle.separate",
  lifecycleReinstate:   "hrms.lifecycle.reinstate",
  lifecyclePromotionCreate: "hrms.lifecycle.promotion.create",
  lifecycleTransferCreate:  "hrms.lifecycle.transfer.create",
  lifecycleTransferIssue:   "hrms.lifecycle.transfer.issue",
  lifecycleTransferRelieve: "hrms.lifecycle.transfer.relieve",
  lifecycleTransferJoin:    "hrms.lifecycle.transfer.join",
  // GAP-HR-RETIREMENT-01
  lifecycleChecklistToggle: "hrms.lifecycle.separation.checklist_toggle",
  lifecycleIssuePpo:        "hrms.lifecycle.separation.issue_ppo",
  nominationComplete:       "hrms.nomination.complete",
  // GAP-HR-OUTSOURCED-01: vendor-supplied workforce contract register.
  // GAP-ADMIN-BULK-SCAN-02: DPDP audit-on-read of scanned documents (published by the route, audited by scan-link-consumer.ts).
  scanLinkDocumentsViewed:  "hrms.scan-link.documents_viewed",
  outsourcedCreate:         "hrms.outsourced.create",
  outsourcedUpdate:         "hrms.outsourced.update",
  loanCreate:               "hrms.loan.create",
  loanEmiPaid:              "hrms.loan.emi_paid",
  // Loan maker-checker: create -> pending; approve (second actor) -> approved; disburse -> active.
  loanApprove:              "hrms.loan.approve",
  loanDisburse:             "hrms.loan.disburse",
  // GAP-HR-LOANS-02: audit-on-export for the HR loans CSV (same async shape as
  // medicalClaimsListRead: route publishes, consumer writes the audit outbox).
  loanExportRecorded:       "hrms.loan.export_recorded",
  // GAP-ADMIN-DEVICES-04: audit-on-export for the device-trust CSV (employee + device data).
  deviceExportRecorded:     "hrms.device_trust.export_recorded",
  // GAP2-ADMIN-DEVICES-01: audit-on-reveal of a device clear IP (the list shows it masked).
  deviceIpRevealed:         "hrms.device_trust.ip_revealed",
  salaryAdvanceCreate:      "hrms.salary_advance.create",
  salaryAdvanceApprove:     "hrms.salary_advance.approve",
  salaryAdvanceReject:      "hrms.salary_advance.reject",

  // deputation
  deputationCreate:     "hrms.deputation.create",
  deputationExtend:     "hrms.deputation.extend",
  deputationRevert:     "hrms.deputation.revert",
  // PAY-PROFILES: deputation-order pay terms (Option A/B, station, parent/post basic, DA source).
  deputationPayTermsUpdate: "hrms.deputation.pay_terms.update",
  // PAY-PROFILES: per-employee pay profile, maker (request) / checker (decide).
  payProfileRequest:    "hrms.pay_profile.request",
  payProfileDecide:     "hrms.pay_profile.decide",

  // GAP-HR-ONBOARDING-02: create an employee's onboarding tasks from a template.
  onboardingApplyTemplate: "hrms.onboarding.apply_template",

  // GAP-HR-GRIEVANCE-01/02: grievance register (register / assign / dispose + DPDP detail-read audit).
  grievanceRegister:    "hrms.grievance.register",
  grievanceAssign:      "hrms.grievance.assign",
  grievanceDispose:     "hrms.grievance.dispose",
  grievanceRead:        "hrms.grievance.read",

  // social: travel-request / expense-claim creates (route -> command -> consumer insert).
  travelRequestCreate:  "hrms.social.travel_request_create",
  expenseCreate:        "hrms.social.expense_create",
  // GAP-HR-SOCIAL-FEED-01 (DPDP): an employee's own opt-in / opt-out of having
  // their birthday shown on the social feed (employee.hrms_employees.share_birthday).
  // Route -> command -> consumer (markProcessed + guarded write + audit, one tx).
  birthdaySharingSet:   "hrms.social.birthday_sharing_set",
  // GAP-HR-SOCIAL-FEED-01 (DPDP): audit-on-read when a social-feed response
  // actually disclosed DOB-derived birthday entries. Published (fire-and-forget)
  // from the route and recorded to the audit outbox by social/consumer.ts, same
  // shape as medicalClaimsListRead (routes must not write to Postgres directly).
  socialFeedBirthdaysRead: "hrms.social.feed_birthdays_read",

  // medical
  medicalClaimCreate:    "hrms.medical_claim.create",
  medicalClaimApprove:   "hrms.medical_claim.approve",
  // GAP-HR-MEDICAL-01: DPDP audit-on-read for a privileged (HR/manager)
  // bulk list read of others' medical claims — published (fire-and-forget)
  // from the route, recorded to the audit outbox by the consumer below,
  // same async CQRS shape as every other command in this file (routes must
  // not write to Postgres directly; see f3-leftover-hrms-cqrs.test.ts).
  medicalClaimsListRead: "hrms.medical_claims.list_read",
  // Medical insurance write path (HR only): route validates, encrypts the card
  // number / scheme id and publishes; medical/insurance-consumer.ts upserts or
  // deletes employee.medical_insurance + the audit event in one transaction.
  medicalInsuranceUpsert: "hrms.medical_insurance.upsert",
  medicalInsuranceDelete: "hrms.medical_insurance.delete",
  // GAP-LEARNING-MY-LEARNING-01 (DPDP): audit-on-read when HR or a manager reads
  // ANOTHER employee's learning enrolments / counts. Published from the route,
  // recorded to the audit outbox by learning/f3-consumer.ts (routes may not
  // write to Postgres directly).
  learningEnrolmentsRead: "hrms.learning.enrolments_read",

  // DPDP audit-on-read: HR or a manager reading ANOTHER employee's competency
  // profile / gap analysis. Recorded by competency/f3-consumer.ts.
  competencyEmployeeRead: "hrms.competency.employee_read",

  // claims (LTC / CEA)
  claimCreate:          "hrms.claim.create",
  claimApprove:         "hrms.claim.approve",
  claimReject:          "hrms.claim.reject",

  // pension
  pensionInitiate:      "hrms.pension.initiate",
  pensionApprove:       "hrms.pension.approve",
  pensionCalculate:     "hrms.pension.calculate",
  // Pension case workflow (modules/pension/case-*.ts, consumer.ts): maker proposes, a different officer decides.
  pensionCaseProposeSanction:  "hrms.pension_case.propose_sanction",
  pensionCaseRevisionPropose:  "hrms.pension_case.revision_propose",
  pensionCaseRevisionDecide:   "hrms.pension_case.revision_decide",
  pensionCaseFamilyPropose:    "hrms.pension_case.family_propose",
  pensionCaseFamilyDecide:     "hrms.pension_case.family_decide",

  // gpf
  gpfAdvance:           "hrms.gpf.advance",
  gpfWithdrawal:        "hrms.gpf.withdrawal",
  gpfFinalSettlement:   "hrms.gpf.final_settlement",

  // seniority
  seniorityGenerate:    "hrms.seniority.generate",
  seniorityApprove:     "hrms.seniority.approve",
  seniorityGenerateCadre: "hrms.seniority.generate_cadre",
  // DPC workflow (modules/seniority/dpc-*.ts)
  dpcScreen:            "hrms.dpc.screen",
  dpcPreparePanel:      "hrms.dpc.prepare_panel",
  dpcRecordMeeting:     "hrms.dpc.record_meeting",
  dpcProposeOrder:      "hrms.dpc.propose_order",
  dpcDecideOrder:       "hrms.dpc.decide_order",

  // service-book
  serviceBookAddEntry:  "hrms.service_book.add_entry",
  serviceBookVerify:    "hrms.service_book.verify",

  // apar
  aparCreate:           "hrms.apar.create",
  aparSubmit:           "hrms.apar.submit",
  aparReview:           "hrms.apar.review",
  aparAccept:           "hrms.apar.accept",

  // geo-attendance
  geoCheckIn:           "hrms.geo_attendance.check_in",
  geoCheckOut:          "hrms.geo_attendance.check_out",
  // GAP-HR-ATTENDANCE-REPORTEES-01 (DPDP): audit-on-read for a privileged
  // bulk read of other employees' geo-attendance via GET .../reportees —
  // see geo-attendance/routes.ts's auditReporteesListRead doc comment.
  geoAttendanceReporteesRead: "hrms.geo_attendance.reportees_read",

  // holidays
  holidayCreate:        "hrms.holiday.create",
  holidayDelete:        "hrms.holiday.delete",

  // id-cards
  idCardIssue:          "hrms.id_card.issue",
  idCardSuspend:        "hrms.id_card.suspend",
  idCardRevoke:         "hrms.id_card.revoke",
  idCardReactivate:     "hrms.id_card.reactivate",

  // pay-matrix
  payMatrixIncrement:   "hrms.pay_matrix.annual_increment",

  // reservation
  rosterCreate:         "hrms.roster.create",
  rosterGeneratePoints: "hrms.roster.generate_points",
  sanctionedPostCreate: "hrms.sanctioned_post.create",

  // workforce-planning
  workforcePlanRefresh: "hrms.workforce_plan.refresh",

  // contracts
  contractCreate:          "hrms.contract.create",
  contractActivate:        "hrms.contract.activate",
  contractTerminate:       "hrms.contract.terminate",
  contractRenewalInitiate: "hrms.contract.renewal.initiate",
  contractRenewalBulk:     "hrms.contract.renewal.bulk",
  contractExpiryDetect:    "hrms.contract.expiry.detect",
  contractAutoSeparate:    "hrms.contract.auto_separate",
  // S8 G5: rebuild the employee contract/project read-model for one tenant (opt-in per tenant).
  contractProjectionReconcile: "hrms.contract.projection.reconcile",
  // F3 leftover — generic route-write command bus for residual sync lifts
  f3RouteWrite: "hrms.f3.route_write",
  leaveCancel: "hrms.leave.cancel",
  // V4-B-01: comp-off earn (HR grant) / redeem — persisted via modules/leave/comp-off-consumer.ts
  compOffEarn: "hrms.comp_off.earn",
  compOffRedeem: "hrms.comp_off.redeem",
  // GAP-HR-LEAVE-APPLY-05: per-tenant half-day / short-leave switch
  leaveTenantConfigSet: "hrms.leave.tenant_config.set",
  // fin-hr-02: per-tenant HR policy settings (modules/policy-settings)
  policySettingSet: "hrms.policy_setting.set",
  // S8-G4: private grade bands (modules/grade-bands/*)
  gradeBandCreate:     "hrms.grade_band.create",
  gradeBandUpdate:     "hrms.grade_band.update",
  gradeBandSetActive:  "hrms.grade_band.set_active",
  gradeBandDelete:     "hrms.grade_band.delete",
  // GAP-LEARNING-ASSESSMENTS-VERIFY-01: DPDP audit-on-read for a certificate
  // verification lookup — published (fire-and-forget) from the verify route,
  // recorded to the audit outbox by assessment/consumer.ts, same async CQRS
  // shape as medicalClaimsListRead (routes must not write to Postgres
  // directly; see f3-leftover-hrms-cqrs.test.ts).
  assessmentCertificateVerified: "hrms.assessment_certificate.verified",
  // workforce-core: the single applyPosting write path (ST-M01-09, D-ST-09/10).
  // The ONLY way a posting changes. Published by smarttransfer-service (via the
  // frozen `hrms.posting.apply` contract, D-ST-10) and — when the flag is on —
  // by HRMS's own transfer paths acting as thin callers. Idempotent on the
  // ORDER id (deterministic messageId from orderId, never the entity id).
  postingApply: "hrms.posting.apply",
} as const;

export const EVENTS = {
  certificateIssued: "assessment.certificate.issued",
  employeeCreated:   "hrms.employee.created",
  employeeUpdated:   "hrms.employee.updated",
  employeeSeparated: "hrms.employee.separated",
  leaveApplied:      "hrms.leave.applied",
  leaveApproved:     "hrms.leave.approved",
  attendanceMarked:  "hrms.attendance.marked",
  attendancePeriodLocked:   "hrms.attendance.period_locked",
  attendancePeriodUnlocked: "hrms.attendance.period_unlocked",
  claimApproved:     "hrms.claim.approved",
  // consultant / invoice (194J) — consumed by Finance AP
  consultantInvoiceApproved: "hrms.consultant_invoice.approved",
  consultantInvoicePaid:     "hrms.consultant_invoice.paid",
  // third-party / agency (194C, CLRA) — consumed by Finance AP
  contractorBillApproved:    "hrms.contractor_bill.approved",
  contractorBillPaid:        "hrms.contractor_bill.paid",
  // apprentice / NAPS stipend — consumed by Finance AP + NAPS reimbursement claim
  apprenticeStipendApproved: "hrms.apprentice_stipend.approved",
  apprenticeStipendPaid:     "hrms.apprentice_stipend.paid",
  // SVC-003: a recruitment hire filled a position for an auto-generated
  // manpower-plan requisition (consumed by modules/manpower-planning).
  positionFilled:    "hrms.recruitment.position_filled",
  // R-RA-0142: interview communication queued for delivery (consumed by the
  // notification service). Only emitted when interview comms are flag-enabled.
  interviewCommDispatch: "hrms.interview.comm.dispatch",

  // contracts
  contractCreated:    "hrms.contract.created",
  regularisationApproved: "hrms.attendance.regularisation.approved",
  regularisationRejected: "hrms.attendance.regularisation.rejected",
  contractRenewed:    "hrms.contract.renewed",
  contractExpired:    "hrms.contract.expired",
  contractEscalated:  "hrms.contract.escalated",
  contractSeparated:  "hrms.contract.separated",
  // HIGH fix: a transfer changes an employee's posting (and sometimes their
  // pay-structure) but previously published nothing afterward -- unlike
  // employeeCreated/employeeUpdated/employeeSeparated, there was no signal
  // for anything downstream to react to a completed transfer. Published by
  // BOTH transfer paths (employee/consumer.ts's direct employeeTransfer
  // command, and lifecycle/eoffice-consumer.ts's eOffice-approved posting).
  employeeTransferred: "hrms.employee.transferred",
} as const;

/**
 * Workforce Core posting topics (ST-M01-09) are frozen in the #1976 contract
 * pack (`hrms.posting.applied` / `hrms.posting.changed`). They are intentionally
 * NOT declared as an exported EVENTS-style map here: their declared consumers
 * (payroll OPEN D-ST-13; estab/notification; smarttransfer-service
 * reconciliation PR #1979, unmerged) are not wired on main, so advertising them
 * would be a publish-into-void orphan that trips the cross-service-events
 * ratchet (D-101; D-ST-09/13 are PROPOSED). The posting FACT is carried on
 * audit.event.record (consumer.ts) in the same transaction. When
 * HRMS_POSTING_EVENTS_ENABLED is on, apply.ts / legacy-bridge.ts publish the
 * topics by their frozen-contract literal names — same deferral precedent as
 * ST-M01-03 / ST-M01-12.
 */

export const CONSUMED_EVENTS = {
  tenantCreated: "tenant.tenant.created",
  // eOffice (estab-service) decision callback for an HR transfer eFile
  // (source_ref_type "hr_transfer"). Closes the approval loop — see
  // modules/lifecycle/eoffice-consumer.ts.
  transferFileDecided: "hrms.transfer.file_decided",
  // eOffice decision callback for an HR promotion eFile
  // (source_ref_type "hr_promotion"). See modules/lifecycle/promotion-eoffice-consumer.ts.
  promotionFileDecided: "hrms.promotion.file_decided",
  // eOffice decision callback for an HR disciplinary eFile
  // (source_ref_type "hr_disciplinary"). See modules/disciplinary/eoffice-consumer.ts.
  disciplinaryFileDecided: "hrms.disciplinary.file_decided",
  // eOffice decision callback for a special leave eFile
  // (source_ref_type "hr_leave_special"). See modules/leave/eoffice-consumer.ts.
  leaveSpecialFileDecided: "hrms.leave_special.file_decided",
  // eOffice decision callback for an HR recruitment eFile
  // (source_ref_type "hr_recruitment"). See modules/recruitment/eoffice-consumer.ts.
  recruitmentFileDecided: "hrms.recruitment.file_decided",
  // meeting-service board/committee free-text HR decision (Req 22.3). Opens a
  // PENDING_REVIEW triage item — see modules/board-intake/consumer.ts. Payload:
  // { decisionId, meetingId, text, authority?, effectiveDate?, committeeId? }.
  boardDecisionHr: "meeting.decision.hr",

  // contracts
  contractRenewalDecided: "hrms.contract.renewal.decided",

  // HIGH fix: payroll-service creates/approves a salary revision in one step
  // (payroll.payroll_salary_revisions -- there is no separate approval
  // status; the creating actor is recorded as approved_by) and already
  // published this event, but nothing in hrms-service consumed it, so
  // hrmsEmployees.basicMinor went stale the moment a revision landed in
  // payroll. Consumed by modules/integration/consumer.ts to sync
  // basicMinor -- hrms-service's own separation/gratuity computation reads
  // emp.basicMinor directly, so a stale figure could otherwise be used at
  // exit. Topic string must match payroll-service's src/topics.ts EVENTS.salaryRevisionCreated.
  salaryRevisionCreated: "payroll.salary_revision.created",
} as const;

export const SERVICE = "hrms";
