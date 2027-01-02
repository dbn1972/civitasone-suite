export const COMMANDS = {
  structureCreate:        "payroll.structure.create",
  runCreate:              "payroll.run.create",
  runApprove:             "payroll.run.approve",
  runDisburse:            "payroll.run.disburse",
  runRevert:              "payroll.run.revert",
  runReject:              "payroll.run.reject",
  runFailStuck:           "payroll.run.fail_stuck",
  // DEF-51: abandon a draft/failed run (-> cancelled, terminal).
  runCancel:              "payroll.run.cancel",
  // M9: bank success file for a run in export-only ledger mode (tenant without Finance).
  runBankConfirmation:    "payroll.run.bank_confirmation",
  loanCreate:             "payroll.loan.create",
  loanDisburse:           "payroll.loan.disburse",
  taxDeclarationCreate:   "payroll.tax_declaration.create",
  taxDeclarationUpdate:   "payroll.tax_declaration.update",
  taxDeclarationSubmit:   "payroll.tax_declaration.submit",
  nachReturnProcess:      "payroll.nach_return.process",
  // GAP-PAYROLL-DISBURSEMENT-TRANSFERS: transfer-ledger writes (consumer-side, CQRS)
  disbursementTransferRetry:   "payroll.disbursement_transfer.retry",
  disbursementTransferReconcile: "payroll.disbursement_transfer.reconcile",
  fnfCompute:             "payroll.fnf.compute",
  // GAP-PAYROLL-FNF-01: submit / finance-approve / disburse / reject a
  // settlement (fnf/workflow.ts). Audited only -- no new outbound event.
  fnfTransition:          "payroll.fnf.transition",
  form16BulkGenerate:     "payroll.form16.bulk_generate",
  exemptionCeilingUpsert: "payroll.exemption_ceiling.upsert",
  perquisiteComponentUpsert: "payroll.perquisite_component.upsert",
  // CQRS lift (quality-payroll-95): these routes used to write synchronously
  // in the request path (raw INSERT / Drizzle insert) — moved to async
  // command + idempotent consumer, mirroring works-service #354.
  ddoUpsert:              "payroll.ddo.upsert",
  pensionerCreate:        "payroll.pensioner.create",
  arrearCreate:           "payroll.arrear.create",
  bonusCompute:           "payroll.bonus.compute",
  reimbursementCreate:    "payroll.reimbursement.create",
  // GAP-PAYROLL-REIMBURSEMENTS-02: approve/reject a submitted claim (the
  // run only pays status='approved' claims, so without this a claim could
  // never be paid). Audited only -- no new outbound event.
  reimbursementDecide:    "payroll.reimbursement.decide",
  salaryRevisionCreate:   "payroll.salary_revision.create",
  settingsUpdate:         "payroll.settings.update",
  // PAY-PROFILES: effective-dated HRA floor / deputation-allowance rules.
  allowanceRulesCreate:   "payroll.allowance_rules.create",
  // CQRS lift T1-03 (payroll/gap-routes.ts) — 8 mutating routes moved to
  // publish + idempotent consumer; mirrors ddo/pensioner/arrear/bonus/
  // reimbursement above.
  correctionCreate:       "payroll.correction.create",
  correctionDecide:       "payroll.correction.decide",
  payGroupCreate:         "payroll.paygroup.create",
  flexPlanCreate:         "payroll.flex_plan.create",
  flexElectionUpsert:     "payroll.flex_election.upsert",
  flexElectionDecide:     "payroll.flex_election.decide",
  costingRuleUpsert:      "payroll.costing_rule.upsert",
  // GAP-PAYROLL-COSTING-02: edit split % / deactivate / reactivate a rule.
  costingRuleUpdate:      "payroll.costing_rule.update",
  // S8 G7 (project costing, MIS layer v1)
  costAllocationRequest:  "payroll.cost_allocation.request",
  costAllocationDecide:   "payroll.cost_allocation.decide",
  costAllocationEnd:      "payroll.cost_allocation.end",
  projectCostingSettings: "payroll.project_costing.settings",
  projectCostGenerate:    "payroll.project_cost.generate",
  offCycleCreate:         "payroll.off_cycle.create",
  offCycleProcess:        "payroll.off_cycle.process",
  stateRulesUpsert:       "payroll.state_rules.upsert",
  // F3 leftover CQRS — challan / dsc / sponsor sync route writes
  tdsChallanIngest:       "payroll.tds_challan.ingest",
  dscConfigUpsert:        "payroll.dsc_config.upsert",
  dscConfigRemove:        "payroll.dsc_config.remove",
  sponsorConfigUpsert:    "payroll.sponsor_config.upsert",
  // PR #2459 review B1: opening YTD (pre-go-live / previous employer), maker-checker
  openingYtdCreate:       "payroll.opening_ytd.create",
  openingYtdDecide:       "payroll.opening_ytd.decide",
  bankFileSigningUpdate:  "payroll.bank_file_signing.update",
  reimbursementReceiptPolicyUpdate: "payroll.reimbursement_receipt_policy.update",
  // Read-side audit events previously written via route db.transaction+outbox
  auditRecord:            "payroll.audit.record",
  // GAP-PAYROLL-TAX-DECLARATION-02: investment-proof upload / verification / retention
  taxProofSubmit:         "payroll.tax_proof.submit",
  taxProofDecide:         "payroll.tax_proof.decide",
  taxProofRemove:         "payroll.tax_proof.remove",
  taxProofHold:           "payroll.tax_proof.hold",
  taxProofRetentionSet:   "payroll.tax_proof.retention_set",
  taxProofCutoffSet:      "payroll.tax_proof.cutoff_set",
  taxProofVerifiedFromSet: "payroll.tax_proof.verified_from_set",
  taxProofViewAudit:      "payroll.tax_proof.view_audit",
  taxProofPurge:          "payroll.tax_proof.purge",
  // fin-payroll-02 (finish wave)
  gratuityRuleCreate:     "payroll.gratuity_rule.create",
  arrearDecide:           "payroll.arrear.decide",
  arrearPolicySet:        "payroll.arrear_policy.set",
  perquisiteComponentDelete: "payroll.perquisite_component.delete",
  taxDeclarationWindowSet:   "payroll.tax_declaration_window.set",
  // Owner decision 2026-11-26 (GAP-PAYROLL-TAX-DECLARATION-05): payroll_officer verifies, payroll_admin re-opens.
  loanCeilingSet:            "payroll.loan_ceiling.set",
  taxDeclarationVerify:      "payroll.tax_declaration.verify",
  taxDeclarationReopen:      "payroll.tax_declaration.reopen",
  bonusRuleCreate:        "payroll.bonus_rule.create",
  // Section 8 G2: pay-component master (flag S8_PAY_COMPONENTS_ENABLED)
  ctcTemplateCreate:      "payroll.ctc_template.create",
  payComponentCreate:     "payroll.pay_component.create",
  payComponentUpdate:     "payroll.pay_component.update",
  payComponentSetActive:  "payroll.pay_component.set_active",
  payComponentReorder:    "payroll.pay_component.reorder",
  payStructureLock:       "payroll.pay_structure.lock",
  payStructureNewVersion: "payroll.pay_structure.new_version",
  daRateCreate:           "payroll.da_rate.create",
  daRateDelete:           "payroll.da_rate.delete",
  // fin-payroll-01: tenant slip letterhead (GAP-PAYROLL-SALARY-SLIPS-DETAIL-02)
  // and the manual Form 24Q filing record (GAP-PAYROLL-RETURNS-01).
  letterheadUpsert:       "payroll.letterhead.upsert",
  returnFilingRecord:     "payroll.return_filing.record",
  // fin-payroll-03 gap batch (fin03-consumer.ts)
  ddoSetActive:           "payroll.ddo.set_active",
  // GAP-PAYROLL-STATUTORY-PT-04 (pt-versions-consumer.ts)
  ptVersionCreate:        "payroll.pt_version.create",
  ptVersionDecide:        "payroll.pt_version.decide",
  ptCheckerSet:           "payroll.pt_checker.set",
  // S8 statutory seams (statutory-seams-consumer.ts)
  s8SeamFlagsSet:         "payroll.s8_seam_flags.set",
  s8PfBasisSet:           "payroll.s8_pf_basis.set",
  s8ChangeDecide:         "payroll.s8_change.decide",
  payGroupUpdate:         "payroll.paygroup.update",
  payGroupSetActive:      "payroll.paygroup.set_active",
  // GAP-PAYROLL-PAY-GROUPS-03: effective-dated pay-group membership
  payGroupMemberAssign:   "payroll.paygroup.member.assign",
  payGroupMemberEnd:      "payroll.paygroup.member.end",
  payGroupMemberBulkAssign: "payroll.paygroup.member.bulk_assign",
  payGroupSettingsSet:    "payroll.paygroup.settings.set",
  pensionerSetStatus:     "payroll.pensioner.set_status",
  salaryRevisionDecide:   "payroll.salary_revision.decide",
  // Government loans & advances (advances module): application, maker-checker sanction, disbursal, foreclosure.
  advanceApply:           "payroll.advance.apply",
  advanceSanction:        "payroll.advance.sanction",
  advanceReject:          "payroll.advance.reject",
  advanceDisburse:        "payroll.advance.disburse",
  advanceForeclose:       "payroll.advance.foreclose",
  advanceTypeSet:         "payroll.advance_type.set",
  // Employee claims (claims module): LTC / medical / CEA / TA-DA.
  claimSubmit:            "payroll.claim.submit",
  claimVerify:            "payroll.claim.verify",
  claimSanction:          "payroll.claim.sanction",
  claimReject:            "payroll.claim.reject",
  claimRecordPayment:     "payroll.claim.record_payment",
  claimRuleSet:           "payroll.claim_rule.set",
} as const;

export const EVENTS = {
  runApproved:            "payroll.run.approved",
  runDisbursed:           "payroll.run.disbursed",
  loanDisbursed:          "payroll.loan.disbursed",
  nachReturnProcessed:    "payroll.nach_return.processed",
  fnfComputed:            "payroll.fnf.computed",
  fnfDraftCreated:        "payroll.fnf.draft_created",
  form16BulkCompleted:    "payroll.form16.bulk_completed",
  exemptionCeilingUpserted: "payroll.exemption_ceiling.upserted",
  perquisiteComponentUpserted: "payroll.perquisite_component.upserted",
  dscExpiryWarning:       "payroll.dsc.expiry_warning",
  ddoUpserted:            "payroll.ddo.upserted",
  pensionerCreated:       "payroll.pensioner.created",
  arrearCreated:          "payroll.arrear.created",
  arrearDecided:          "payroll.arrear.decided",
  bonusComputed:          "payroll.bonus.computed",
  reimbursementCreated:   "payroll.reimbursement.created",
  salaryRevisionCreated:  "payroll.salary_revision.created",
  settingsUpdated:        "payroll.settings.updated",
  correctionCreated:      "payroll.correction.created",
  correctionDecided:      "payroll.correction.decided",
  payGroupCreated:        "payroll.paygroup.created",
  flexPlanCreated:        "payroll.flex_plan.created",
  flexElectionUpserted:   "payroll.flex_election.upserted",
  flexElectionDecided:    "payroll.flex_election.decided",
  costingRuleUpserted:    "payroll.costing_rule.upserted",
  costingRuleUpdated:     "payroll.costing_rule.updated",
  /** Per-project cost TOTALS of a run or a reclass batch (no employee id, no per-person amount). Consumed by project-service. */
  projectCostPosted:      "payroll.project_cost.posted",
  offCycleCreated:        "payroll.off_cycle.created",
  offCycleProcessed:      "payroll.off_cycle.processed",
  stateRulesUpserted:     "payroll.state_rules.upserted",
  ptVersionCreated:       "payroll.pt_version.created",
  tdsChallanIngested:     "payroll.tds_challan.ingested",
  dscConfigUpserted:      "payroll.dsc_config.upserted",
  dscConfigRemoved:       "payroll.dsc_config.removed",
  sponsorConfigUpserted:  "payroll.sponsor_config.upserted",
  bankFileSigningUpdated: "payroll.bank_file_signing.updated",
  letterheadUpserted:     "payroll.letterhead.upserted",
  returnFilingRecorded:   "payroll.return_filing.recorded",
  advanceSanctioned:      "payroll.advance.sanctioned",
  advanceDisbursed:       "payroll.advance.disbursed",
  /** One per advance per payroll run that took a recovery instalment from salary. */
  advanceRecovered:       "payroll.advance.recovered",
  claimSanctioned:        "payroll.claim.sanctioned",
  claimPaymentRecorded:   "payroll.claim.payment_recorded",
} as const;

export const CONSUMED_EVENTS = {
  leaveApproved:     "hrms.leave.approved",
  attendanceMarked:  "hrms.attendance.marked",
  regularisationApproved: "hrms.attendance.regularisation.approved",
  employeeCreated:   "hrms.employee.created",
  employeeSeparated: "hrms.employee.separated",
  financePaymentMade: "finance.payment.made",
  ltcClaimApproved:  "hrms.claim.approved",
} as const;

/**
 * Commands payroll sends to other services. Review SF3: the EPF A/c 2
 * minimum top-up journal goes to finance-service's journal command (the same
 * topic inventory-service posts stock journals to).
 */
export const INTEGRATION = {
  glPost: "finance.gl.post",
} as const;

export const SERVICE = "payroll";
