/** Topic + event names owned by finance-service. {service}.{entity}.{action} */

export const COMMANDS = {
  // budget
  budgetCreate:         "finance.budget.create",
  budgetReappropriate:  "finance.budget.re_appropriate",
  reappropriationSubmitApproval: "finance.reappropriation.submit_approval",
  sanctionCreate:       "finance.sanction.create",
  sanctionReject:       "finance.sanction.reject",
  sanctionApprove:      "finance.sanction.approve",
  sanctionSubmitApproval: "finance.sanction.submit_approval",
  // gl
  journalPost:          "finance.gl.post",
  // B22 D5: billing invoice issued / paid -> the AR sub-ledger (gl.finance_ar_ledger), same event as the 1300 journal.
  arLedgerSync:         "finance.subledger.ar.sync",
  journalReverse:       "finance.gl.reverse",
  // DOM-024: maker-checker for MANUAL journal entries only. A manual entry
  // (POST /v1/finance/journals) now publishes journalCreate (lands as
  // pending_approval, not posted); a distinct checker's
  // PATCH /v1/finance/journals/:id/approve publishes journalApprove, which
  // performs the actual posting. Automated/system-generated journals
  // (gl/spine.ts, depreciation, asset_disposal, payroll settlement) are
  // unaffected and still publish/consume journalPost directly.
  journalCreate:        "finance.gl.create",
  journalApprove:       "finance.gl.approve",
  // UAT P2 (J6): a checker rejects a pending manual journal (final; nothing posts).
  journalReject:        "finance.gl.reject",
  // treasury
  challanCreate:        "finance.challan.create",
  depositCreate:        "finance.deposit.create",
  depositRefund:        "finance.deposit.refund",
  depositForfeit:       "finance.deposit.forfeit",
  depositAdjust:        "finance.deposit.adjust",
  // payments
  billCreate:           "finance.bill.create",
  billApprove:          "finance.bill.approve",
  billReject:           "finance.bill.reject",
  paymentInitiate:      "finance.payment.initiate",
  paymentSubmitApproval: "finance.payment.submit_approval",
  gemInvoiceMatch:      "finance.gem.einvoice.match",
  // advances & utilization certificates
  advanceCreate:        "finance.advance.create",
  advanceAdjust:        "finance.advance.adjust",
  ucCreate:             "finance.uc.create",
  // bank-recon
  bankStatementImport:  "finance.bank_statement.import",
  bankStatementReconcile: "finance.bank_statement.reconcile",
  // org-structure
  legalEntityCreate:    "finance.org_structure.legal_entity_create",
  operatingUnitCreate:  "finance.org_structure.operating_unit_create",
  costCenterCreate:     "finance.org_structure.cost_center_create",
  profitCenterCreate:   "finance.org_structure.profit_center_create",
  // period-close
  periodClose:          "finance.period.close",
  periodReopen:         "finance.period.reopen",
  // UAT T-PERIOD: year-end close (opening balances for carry-forward heads + the 31 March lapse statement)
  yearEndClose:         "finance.year_end.close",
  // pfms
  pfmsBatchSign:        "finance.pfms.batch_sign",
  pfmsBatchRelease:     "finance.pfms.batch_release",
  pfmsReleaseResolve:   "finance.pfms.release_resolve",
  pfmsSignatureVoid:    "finance.pfms.signature_void",
  // recon (CAP-059)
  reconRun:             "finance.recon.run",
  reconExceptionAction: "finance.recon.exception_action",
  reconWriteoffPolicySet: "finance.recon.writeoff_policy_set",
  // masters (bank / FY / opening balances)
  bankAccountCreate: "finance.masters.bank_account.create",
  fiscalYearCreate: "finance.masters.fiscal_year.create",
  fiscalYearActivate: "finance.masters.fiscal_year.activate",
  openingBalancesEnter: "finance.masters.opening_balances.enter",
  bankAccountReveal: "finance.masters.bank_account.reveal",
  // fp-finance-01: maker-checker change requests + per-tenant finance settings
  changeRequestSubmit: "finance.change_request.submit",
  changeRequestDecide: "finance.change_request.decide",
  financeSettingsUpdate: "finance.settings.update",
  hoaChangeApply: "finance.hoa.change_apply",
  // GAP2-FINANCE-CHART-OF-ACCOUNTS-07: budget-head (chart-of-accounts) create /
  // update are CQRS'd — the route validates then publishes; the consumer writes.
  accountCreate: "finance.account.create",
  accountUpdate: "finance.account.update",
  // fp-finance-01: registers
  ucVerify: "finance.uc.verify",
  ucReject: "finance.uc.reject",
  ucResubmit: "finance.uc.resubmit",
  guaranteeCreate: "finance.guarantee.create",
  debtCreate: "finance.debt.create",
  debtEmiPay: "finance.debt.emi_pay",
  officeCreate: "finance.office.create",
  // budget allocation / distribution / formulation (F3 CQRS)
  budgetAllocationUpsert: "finance.budget.allocation.upsert",
  budgetAllocationReappropriate: "finance.budget.allocation.reappropriate",
  allocationDistributionCreate: "finance.budget.distribution.create",
  allocationDistributionIssue: "finance.budget.distribution.issue",
  allocationDistributionAcknowledge: "finance.budget.distribution.acknowledge",
  budgetProposalCreate: "finance.budget.proposal.create",
  budgetProposalSubmit: "finance.budget.proposal.submit",
  budgetProposalReview: "finance.budget.proposal.review",
  budgetProposalRevise: "finance.budget.proposal.revise",
  budgetProposalApprove: "finance.budget.proposal.approve",
  // budget outcome / supplementary (F3 CQRS residuals)
  budgetOutcomeCreate: "finance.budget.outcome.create",
  budgetOutcomeAchievement: "finance.budget.outcome.achievement",
  budgetOutcomeEvaluate: "finance.budget.outcome.evaluate",
  demandLinesSet: "finance.budget.demand.lines_set",
  supplementaryCreate: "finance.budget.supplementary.create",
  supplementaryApprove: "finance.budget.supplementary.approve",
  supplementaryReject: "finance.budget.supplementary.reject",
  // recurring / tds (wire routes to existing consumers)
  recurringEntryCreate: "finance.recurring.entry_create",
  recurringEntryUpdate: "finance.recurring.entry_update",
  tdsDeductionRecord: "finance.tds.deduction_record",
  tdsDepositMark: "finance.tds.deposit_mark",
  tdsReturnFile: "finance.tds.return_file",
  // GAP2-FINANCE-STATUTORY-TDS-RETURNS-07: DPDP-audited full-PAN reveal.
  tdsPanReveal: "finance.tds.pan_reveal",
  // DEF-39: CA-verification flag on a statutory TDS slab (route -> command -> consumer).
  tdsRateCaVerify: "finance.tds.rate_ca_verify",
  // fp-finance-02 workflows (route -> command -> consumer; each consumer is one transaction)
  vendorDecide: "finance.vendor.decide",
  vendorBankChangePropose: "finance.vendor.bank_change_propose",
  vendorBankChangeDecide: "finance.vendor.bank_change_decide",
  policyChange: "finance.policy.change",
  policyChangeDecide: "finance.policy.change_decide",
  auditParaTransition: "finance.audit_para.transition",
  instrumentIssue: "finance.instrument.issue",
  instrumentTransition: "finance.instrument.transition",
  instrumentRepresent: "finance.instrument.represent",
  instrumentMarkStale: "finance.instrument.mark_stale",
} as const;

export const EVENTS = {
  sanctionApproved: "finance.sanction.approved",
  billPassed:       "finance.bill.passed",
  billMismatch:     "finance.bill.mismatch",
  /** UAT b10 F93/F94: finance refused a finance.bill.create (code + reason), so the producer is told. */
  billRejected:     "finance.bill.rejected",
  paymentMade:      "finance.payment.made",
  /** DEF-02: money for a challan was matched to a bank-statement credit; consumed by trade/municipal source services. */
  paymentConfirmed: "finance.payment.confirmed",
  glPosted:         "finance.gl.posted",
  glRejected:       "finance.gl.rejected",
  ucReconciled:     "finance.uc.reconciled",
  /** Transaction posted (journal entry committed) — consumed by ml-service for anomaly detection. */
  transactionPosted: "finance.transaction.posted",
  /** SVC-040: a budget outcome has been evaluated (maker-checker). */
  outcomeEvaluated:  "finance.budget.outcome_evaluated",
  /** SVC-031: a departmental budget proposal has been approved (maker-checker). */
  proposalApproved:  "finance.budget.proposal_approved",
  /** SVC-033: an allocation slice has been distributed to a subordinate office. */
  allocationDistributed: "finance.budget.allocation_distributed",
  /** SVC-035: a supplementary/additional grant has been approved (maker-checker). */
  supplementaryApproved: "finance.budget.supplementary_approved",
} as const;

/** Topics consumed from other services (cross-service stitching) */
export const CONSUMED_EVENTS = {
  /** Section 8 NF-3: finance's own refusal event, consumed by the grant reconciler (grants/reconciler.ts) to void a refused grant posting. */
  glRejected:               "finance.gl.rejected",
  eftInitiate:              "finance.payment.eft.initiate",
  auditParaPendingRecovery: "audit.para.pending_recovery",
  payrollRunApproved:       "payroll.run.approved",
  /** BL-03: payroll emits run.disbursed; the previous "payroll.run.finalized"
   * subscription was dead — no service ever emitted that topic, so the salary
   * settlement never posted to the GL. */
  payrollRunDisbursed:      "payroll.run.disbursed",
  grnAccepted:              "procurement.grn.accepted",
  grantUcSubmitted:         "grant.uc.submitted",
  sanctionFileDecided:      "finance.sanction.file_decided",
  paymentFileDecided:       "finance.payment.file_decided",
  reappropriationFileDecided: "finance.reappropriation.file_decided",
  /** ml-service emits anomaly detected when transaction Z-score > 3. */
  mlAnomalyDetected:        "ml.prediction.anomaly_detected",
  /** revenue-service: receipt captured (collections → GL posting). */
  revenueReceiptCaptured:   "revenue.receipt.captured",
  /** revenue-service: refund processed (GL reversal). */
  revenueRefundProcessed:   "revenue.refund.processed",
  /** DEF-25: revenue-service demand raised -> receivable (accrual tenants). payload: { demandId, assesseeId, netMinor }. */
  revenueDemandRaised:      "revenue.demand.raised",
  /** DEF-25: revenue-service demand-to-demand adjustment applied (GL-neutral, audited). */
  revenueAdjustmentApplied: "revenue.adjustment.applied",
  /** DEF-25: revenue-service write-off approved -> Dr contra-revenue / Cr receivable. payload: { writeOffId, amountMinor }. */
  revenueWriteOffApplied:   "revenue.write_off.applied",
  /** DEF-25: revenue-service waiver approved -> Dr contra-revenue / Cr receivable. payload: { waiverId, demandId, amountMinor }. */
  revenueWaiverApplied:     "revenue.waiver.applied",
  /** DEF-24: refund-service payout completed -> Dr contra-revenue / Cr bank. */
  refundDisbursementCompleted: "refund.disbursement.completed",
  /** DEF-24: refund-service payout reversed -> opposite entry. */
  refundDisbursementReversed:  "refund.disbursement.reversed",
  /** billing-service: SaaS invoice issued (revenue recognition). */
  billingInvoiceIssued:     "billing.invoice.issued",
  /** billing-service: SaaS invoice paid (cash receipt → GL). */
  billingInvoicePaid:       "billing.invoice.paid",
  /**
   * Owner: meeting-service. Fires when a board/committee records a decision with a
   * financial implication (Req 22.2). payload: { decisionId, meetingId, text,
   * financialImplication?: string (paise bigint), currency?, authority?, effectiveDate? }.
   * Action: open a PENDING REVIEW sanction-intake item (no auto-sanction; GFR maker-checker).
   */
  meetingDecisionFinancial: "meeting.decision.financial",
  /** FN-14: citizen-service fee-payment offline receipt → GL posting. */
  citizenReceiptIssued:     "citizen.receipt.issued",
  /** V4-G-09: citizen-service approved refund → GL reversal (Dr revenue head / Cr bank). */
  citizenRefundApproved:    "citizen.refund.approved",
} as const;

export const SERVICE  = "finance";
