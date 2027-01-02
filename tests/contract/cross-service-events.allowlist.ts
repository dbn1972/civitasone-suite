import { NO_CONSUMER_BY_DESIGN, NO_CONSUMER_CATEGORY, NO_CONSUMER_DECISION_REF, NO_CONSUMER_DECISION_REF_2026_12_12 } from "./cross-service-events.no-consumer.js";

/**
 * Documented exceptions for the cross-service event contract gate.
 *
 * Adding an entry here is a DELIBERATE architectural statement, reviewed like
 * code. Every entry needs a reason — "it fails CI" is not a reason.
 */

/**
 * Topics that are legitimately produced with no in-repo consumer.
 *
 * Valid reasons only:
 *  - INFRASTRUCTURE SINK: consumed by a generic handler that subscribes
 *    dynamically (audit ingest), so no static CONSUMED_EVENTS entry exists.
 *  - EXTERNAL CONSUMER: consumed outside this repo (webhook, mobile push).
 *  - NO CONSUMER BY DESIGN (audit/status): fire-and-forget audit/status facts,
 *    approved by owner decision 2026-10-07 (PR #1929); see
 *    cross-service-events.no-consumer.ts. Needs a date, a purpose and the decision
 *    reference. NOT for events with an expected downstream effect.
 */
export const PRODUCER_ONLY_ALLOWLIST: Record<string, string> = {
  ...NO_CONSUMER_BY_DESIGN,
  // payroll-service: government loans & advances, and employee claims (feat/payroll-loans-claims).
  "payroll.advance.sanctioned": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — advance sanctioned audit/status fact in the loans-and-advances sanction history (the maker-checker outcome); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "payroll.claim.sanctioned": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — claim sanctioned audit/status fact in the employee-claims sanction history (the maker-checker outcome); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "payroll.advance.disbursed": `PLANNED — 2027-01-02 — advance disbursed is a hand-off event: the finance-service consumer that books the advance disbursement (employee advance receivable) is DEFERRED, not absent by design; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (payroll loans & claims section)`,
  "payroll.advance.recovered": `PLANNED — 2027-01-02 — advance recovered is a hand-off event (one per advance per payroll run): the finance-service consumer that clears the employee advance receivable against the salary recovery is DEFERRED, not absent by design; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (payroll loans & claims section)`,
  "payroll.claim.payment_recorded": `PLANNED — 2027-01-02 — claim payment recorded is a hand-off event: the employee notification and the finance-service reimbursement booking consumers are DEFERRED, not absent by design; the payment itself already flows through payroll.payroll_reimbursements into the run; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (payroll loans & claims section)`,
  "project.dpr.transitioned": `${NO_CONSUMER_CATEGORY} — 2026-10-07 — dpr transitioned audit/status fact in the project lifecycle history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "project.escalation.actioned": `${NO_CONSUMER_CATEGORY} — 2026-10-07 — escalation actioned audit/status fact in the project lifecycle history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  // DEF-49 (PR #2759): terminal audit/status facts of the physical-verification maker-checker. Their user-facing
  // effect is already carried by the finance.audit.event emitted in the same transaction. Covered by the
  // 2026-12-12 decision, NOT the 2026-10-07 one. `stock.physical.approved` is deliberately NOT here: it is tracked
  // debt (variance GL posting), see docs/ORPHAN-EVENTS-FOLLOWUP.md.
  "stock.physical.pending_approval": `${NO_CONSUMER_CATEGORY} — 2026-12-12 — physical pending approval audit/status fact (stock verification count awaiting a checker) in the stock maker-checker history; no business consumer expected — ${NO_CONSUMER_DECISION_REF_2026_12_12}`,
  "stock.physical.rejected": `${NO_CONSUMER_CATEGORY} — 2026-12-12 — physical rejected audit/status fact (stock verification count refused by the checker) in the stock maker-checker history; no business consumer expected — ${NO_CONSUMER_DECISION_REF_2026_12_12}`,
  "court.limitation.computed": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — limitation computed audit/status fact (a statutory clock was calculated for a case); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.limitation.expiring": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — limitation expiring audit/status fact (a clock is within its warning window); the alert/notification consumer is the deferred section 20 wave; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.limitation.expired": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — limitation expired audit/status fact (a clock lapsed); the alert/notification consumer is the deferred section 20 wave; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.condonation.filed": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — condonation filed audit/status fact in the delay-condonation history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.condonation.approved": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — condonation approved audit/status fact in the delay-condonation history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.condonation.rejected": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — condonation rejected audit/status fact in the delay-condonation history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.sla.paused": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — sla paused audit/status fact in the disposal SLA history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.sla.resumed": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — sla resumed audit/status fact in the disposal SLA history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.sla.breached": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — sla breached audit/status fact in the disposal SLA history; the alert/dashboard consumer is the deferred section 42 wave; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.order.reserved": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — order reserved audit/status fact (judgment reserved for pronouncement) in the reserved-order history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.order.reserved_overdue": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — order reserved overdue audit/status fact in the reserved-order history; the alert/dashboard consumer is the deferred section 20/42 wave; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.order.reserved_extended": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — order reserved extended audit/status fact in the reserved-order history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.order.reserved_pronounced": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — order reserved pronounced audit/status fact in the reserved-order history; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "legal.limitation.alert": `${NO_CONSUMER_CATEGORY} — 2026-12-12 — limitation alert audit/notification fact (statutory deadline approaching) in the legal limitation history; no business consumer expected — ${NO_CONSUMER_DECISION_REF_2026_12_12}`,
  "court.adjournment.requested": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — adjournment requested audit/status fact (a hearing adjournment was sought) in the adjournment history (§20); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.adjournment.approved": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — adjournment approved audit/status fact carrying the recorded SLA/limitation impact projection in the adjournment history (§20); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.adjournment.rejected": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — adjournment rejected audit/status fact in the adjournment history (§20); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.adjournment.cost_imposed": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — adjournment cost imposed audit/status fact (paise amount) in the adjournment history (§20); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.adjournment.limit_exceeded": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — adjournment limit exceeded audit/status alert fact (per-case adjournment limit tripped); the alert/notification consumer is a deferred section 20 follow-up (§20); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.adjournment.disposal_at_risk": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — adjournment disposal at risk audit/status alert fact (projected SLA breach or limitation exposure); the alert/dashboard consumer is a deferred section 20 follow-up (§20); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.calendar.holiday_saved": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — calendar holiday saved (created or amended) audit/status fact in the working-calendar master history (§7/§17.4/§18); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.calendar.holiday_deactivated": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — calendar holiday deactivated audit/status fact in the working-calendar master history (§7/§17.4/§18); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.calendar.vacation_saved": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — calendar vacation saved (created or amended) audit/status fact in the working-calendar master history (§7/§17.4/§18); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.calendar.vacation_deactivated": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — calendar vacation deactivated audit/status fact in the working-calendar master history (§7/§17.4/§18); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.calendar.config_saved": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — calendar config saved audit/status fact (weekly-off pattern / rollover switch) in the working-calendar master history (§7/§17.4/§18); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.officer.registered": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — officer registered audit/status fact in the court-officer master history (§8.1/§41), PII-free (ids and codes only); the allocation/cause-list consumers are the deferred §16/§17 wave; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.officer.updated": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — officer updated audit/status fact (master amended) in the court-officer master history (§8.1/§41), PII-free; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.officer.deactivated": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — officer deactivated audit/status fact in the court-officer master history (§8.1/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.officer.reactivated": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — officer reactivated audit/status fact in the court-officer master history (§8.1/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.officer.assigned": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — officer assigned to a court audit/status fact in the officer-mapping history (§8.2/§41); the allocation/cause-list/hearing-calendar consumers are the deferred §16/§17.2/§18 wave; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.officer.additional_charge_set": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — officer additional charge set audit/status fact in the officer-mapping history (§8.2/§41); the allocation/cause-list consumers are the deferred §16/§17.2 wave; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.officer.assignment_ended": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — officer assignment ended audit/status fact (closed, history kept) in the officer-mapping history (§8.2/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.officer.transferred": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — officer transferred audit/status fact (predecessor closed, successor opened) in the officer-mapping history (§8.2/§41); the allocation/cause-list consumers are the deferred §16/§17.2 wave; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.officer.substitute_set": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — officer substitute set audit/status fact (substitute officer named) in the officer-mapping history (§8.2/§41); the allocation/cause-list consumers are the deferred §16/§17.2 wave; no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.room.created": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court room created audit/status fact in the court-room master history (§7/§17.2/§18); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.room.updated": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court room updated (fields or active/under-maintenance status) audit/status fact in the court-room master history (§7/§17.2/§18); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.room.deactivated": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court room deactivated (decommissioned) audit/status fact in the court-room master history (§7/§17.2/§18); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.room.blackout_set": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court room blackout set (window created or cancelled) audit/status fact in the court-room master history (§7/§17.2/§18); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.fee.schedule_saved": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court fee schedule saved (created or amended) audit/status fact in the court-fee rate master history (§31); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.fee.assessed": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court fee assessed audit/status fact (fee due computed from the schedule for a filing/action) (§31); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.fee.paid": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court fee paid status fact (payment recorded against an assessment) in the court-fee ledger history; treasury/revenue hand-off is deferred (reference carried as treasuryRef) (§31); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.fee.receipt_issued": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court fee receipt issued audit/status fact (e-receipt for a recorded payment) in the court-fee ledger history (§31); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.fee.exempted": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court fee exempted audit/status fact (exemption approved by a checker) in the court-fee ledger history (§31); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.fee.waived": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court fee waived audit/status fact (waiver approved by a checker) in the court-fee ledger history (§31); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.fee.refunded": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court fee refunded audit/status fact (refund approved by a checker) in the court-fee ledger history; treasury refund hand-off is deferred (§31); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.fee.reconciled": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — court fee reconciled audit/status fact (payment matched or mismatched against the statement) in the court-fee ledger history (§31); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.mediation.referred": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — mediation referred audit/status fact in the court mediation history (§29/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.mediation.mediator_assigned": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — mediation mediator assigned audit/status fact in the court mediation history (§29/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.mediation.consented": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — mediation consented (party consent recorded) audit/status fact in the court mediation history (§29/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.mediation.session_recorded": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — mediation session recorded (no note content) audit/status fact in the court mediation history (§29/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.mediation.settled": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — mediation settled outcome audit/status fact in the court mediation history (§29/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.mediation.failed": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — mediation failed outcome (reason code only) audit/status fact in the court mediation history (§29/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.mediation.returned_to_court": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — mediation returned to court audit/status fact in the court mediation history (§29/§41); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.mediation.compromise_referred": `PLANNED — 2027-01-02 — settlement hand-off event (spec §29 compromise decree / §23 order): the order-module compromise-decree consumer is DEFERRED to a tracked follow-up, see docs/ORPHAN-EVENTS-FOLLOWUP.md (Court Wave 8). Expected downstream effect; NOT an audit/status-only fact.`,
  "court.allocation.allocated": `PLANNED — 2027-01-02 — allocation allocated (CaseAllocated, §45) is a hand-off event: the downstream consumers (officer/party notification, cause-list and hearing scheduling, case-registry assigned bench) are DEFERRED, not absent by design (§16/§45); tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (Court Wave 9 case-allocation section)`,
  "court.allocation.transferred": `PLANNED — 2027-01-02 — allocation transferred is a hand-off event: the downstream consumers (notification of the new officer/parties, cause-list re-listing, case-registry assigned bench) are DEFERRED (§16/§45); tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (Court Wave 9 case-allocation section)`,
  "court.allocation.recused": `PLANNED — 2027-01-02 — allocation recused is a hand-off event: the downstream consumers (notification, cause-list re-listing, case-registry assigned bench) are DEFERRED (§16/§45); tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (Court Wave 9 case-allocation section)`,
  "court.allocation.conflict_declared": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — allocation conflict declared (conflict-of-interest rule declared or withdrawn) audit/status fact in the case-allocation history (§16/§41/§45); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.custody_recorded": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence custody recorded audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.legal_hold_placed": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence legal hold placed audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.legal_hold_released": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence legal hold released audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.objection_raised": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence objection raised audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.objection_ruled": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence objection ruled audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.sealed": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence sealed audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.unsealed": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence unsealed audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.classified": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence classified audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.redacted": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence redacted audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.version_added": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence version added audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.dsc_signed": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence dsc signed audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.disposed": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence disposed audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  "court.evidence.accessed": `${NO_CONSUMER_CATEGORY} — 2027-01-01 — evidence accessed audit/status fact in the court evidence custody history (court-evidence-integrity, §22/§41/§54); no business consumer expected — ${NO_CONSUMER_DECISION_REF}`,
  // SmartTransfer transfer lifecycle (M02+, feat/smarttransfer-lifecycle): frozen smarttransfer.* contracts name audit-service /
  // notification-service as consumers; neither subscribes yet. Audit facts also ride audit.event.record (consumed today).
  "smarttransfer.preference.submitted": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — preference submitted audit/status fact in the transfer-preference history (ranked station preferences recorded); no business consumer expected — ${NO_CONSUMER_DECISION_REF} — applied to the SmartTransfer lifecycle by PR #2870 (2027-01-02)`,
  "smarttransfer.scenario.created": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — scenario created audit/status fact in the allocation-scenario history; no business consumer expected — ${NO_CONSUMER_DECISION_REF} — applied to the SmartTransfer lifecycle by PR #2870 (2027-01-02)`,
  "smarttransfer.assignment.proposed": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — assignment proposed audit/status fact in the allocation-run history (the solver's recommended posting); no business consumer expected — ${NO_CONSUMER_DECISION_REF} — applied to the SmartTransfer lifecycle by PR #2870 (2027-01-02)`,
  "smarttransfer.evidence.recorded": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — evidence recorded audit/status fact anchoring a run's snapshot hash, policy-pack hash, solver version and seed for replay; no business consumer expected — ${NO_CONSUMER_DECISION_REF} — applied to the SmartTransfer lifecycle by PR #2870 (2027-01-02)`,
  "smarttransfer.order.drafted": `${NO_CONSUMER_CATEGORY} — 2027-01-02 — order drafted audit/status fact in the transfer-order history (maker step of the maker-checker); no business consumer expected — ${NO_CONSUMER_DECISION_REF} — applied to the SmartTransfer lifecycle by PR #2870 (2027-01-02)`,
  "smarttransfer.request.submitted": `PLANNED — 2027-01-02 — request submitted hand-off: the notification-service consumer (acknowledgement to the employee / reporting officer) is DEFERRED; expected downstream effect, not an audit-only fact; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (SmartTransfer lifecycle section)`,
  "smarttransfer.run.completed": `PLANNED — 2027-01-02 — run completed hand-off: the notification-service consumer (alert to the cycle administrator that proposed assignments are ready for review) is DEFERRED; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (SmartTransfer lifecycle section)`,
  "smarttransfer.run.failed": `PLANNED — 2027-01-02 — run failed hand-off: the notification-service consumer (alert to the cycle administrator) is DEFERRED; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (SmartTransfer lifecycle section)`,
  "smarttransfer.order.issued": `PLANNED — 2027-01-02 — order issued hand-off: the notification-service consumer (order served on the employee) and the hrms-service posting consumer (hrms.posting.apply, gated by HRMS_POSTING_EVENTS_ENABLED / OPEN D-ST-13) are DEFERRED; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (SmartTransfer lifecycle section)`,
  "smarttransfer.order.cancelled": `PLANNED — 2027-01-02 — order cancelled hand-off: the notification-service consumer (employee + reporting officer told the order is withdrawn/superseded) is DEFERRED; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (SmartTransfer lifecycle section)`,
  "smarttransfer.relieving.recorded": `PLANNED — 2027-01-02 — relieving recorded hand-off: the notification-service consumer (destination office told the employee is relieved) and the payroll LPC consumer (OPEN D-ST-13) are DEFERRED; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (SmartTransfer lifecycle section)`,
  "smarttransfer.joining.recorded": `PLANNED — 2027-01-02 — joining recorded hand-off: the notification-service consumer (source + destination offices) and the payroll/estab posting consumers (OPEN D-ST-13) are DEFERRED; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (SmartTransfer lifecycle section)`,
  "smarttransfer.appeal.submitted": `PLANNED — 2027-01-02 — appeal submitted hand-off: the notification-service consumer (appeal authority work-queue alert, employee acknowledgement) is DEFERRED; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (SmartTransfer lifecycle section)`,
  "smarttransfer.appeal.decided": `PLANNED — 2027-01-02 — appeal decided hand-off: the notification-service consumer (employee told the outcome; re-order notice on a modified outcome) is DEFERRED; tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md (SmartTransfer lifecycle section)`,
  // NOTE: `audit.event.record` was previously listed here on the stated grounds
  // that audit-service had "no per-topic CONSUMED_EVENTS declaration". That was
  // factually wrong — audit-service declared it in a map named CONSUME_TOPICS,
  // which the gate's name list did not recognise, so the contract was invisible
  // and the allowlist was papering over a parser gap. The map has been renamed
  // to CONSUMED_EVENTS and the entry removed. Do not re-add allowlist entries to
  // work around extractor limitations — fix the extractor.
};

/**
 * Topics a service subscribes to that have no in-repo producer.
 *
 * Valid reasons only:
 *  - EXTERNAL PRODUCER: emitted by an external system into our queue
 *    (payment gateway callback, government rail webhook bridge).
 *  - PLANNED: producer lands in a tracked follow-up — MUST carry an issue ref.
 */
export const CONSUMER_ONLY_ALLOWLIST: Record<string, string> = {};

/**
 * Prefix-matched producer-only allowances, for whole families of events that are
 * fanned out to external subscribers (notification transport, webhooks).
 */
export const PRODUCER_ONLY_PREFIX_ALLOWLIST: Record<string, string> = {
  "notification.":
    "EXTERNAL DELIVERY — notification-service terminates these topics into email/SMS/push/webhook transports; there is no downstream in-repo consumer by design.",
};

// `Object.hasOwn` rather than bare index access: a topic literally named
// "constructor" or "toString" would otherwise resolve to a prototype member and
// be silently treated as allowlisted.
export function isProducerOnlyAllowed(topic: string): string | null {
  if (Object.hasOwn(PRODUCER_ONLY_ALLOWLIST, topic)) {
    return PRODUCER_ONLY_ALLOWLIST[topic] ?? null;
  }
  for (const [prefix, reason] of Object.entries(PRODUCER_ONLY_PREFIX_ALLOWLIST)) {
    if (topic.startsWith(prefix)) return reason;
  }
  return null;
}

export function isConsumerOnlyAllowed(topic: string): string | null {
  if (!Object.hasOwn(CONSUMER_ONLY_ALLOWLIST, topic)) return null;
  return CONSUMER_ONLY_ALLOWLIST[topic] ?? null;
}

/** Every allowlist entry must carry a non-empty, categorised reason. */
export function allowlistIntegrityErrors(): string[] {
  const errs: string[] = [];
  const CATEGORIES = ["INFRASTRUCTURE SINK", "EXTERNAL CONSUMER", "EXTERNAL DELIVERY", "EXTERNAL PRODUCER", "PLANNED", NO_CONSUMER_CATEGORY];
  const check = (name: string, rec: Record<string, string>): void => {
    for (const [topic, reason] of Object.entries(rec)) {
      if (!reason || reason.trim().length < 20) {
        errs.push(`${name}["${topic}"] has no substantive reason`);
      } else if (!CATEGORIES.some((c) => reason.startsWith(c))) {
        errs.push(`${name}["${topic}"] reason must start with one of: ${CATEGORIES.join(" | ")}`);
      } else if (reason.startsWith(NO_CONSUMER_CATEGORY)) {
        const parts = reason.split(" — ").map((x) => x.trim());
        const date = parts[1] ?? "";
        const purpose = parts[2] ?? "";
        const ref = parts.slice(3).join(" — ");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          errs.push(`${name}["${topic}"] NO CONSUMER entry needs an ISO date as its second segment`);
        }
        if (purpose.length < 25 || !/audit|status|history|record|notification/i.test(purpose)) {
          errs.push(`${name}["${topic}"] NO CONSUMER entry must name the audit/status purpose of the event (>=25 chars)`);
        }
        // The purpose must be specific to THIS event: it has to name the event (everything
        // after the service prefix, underscores as spaces), so one generic template cannot
        // be pasted across entries.
        const named = topic.split(".").slice(1).join(" ").replace(/_/g, " ").toLowerCase();
        if (!purpose.toLowerCase().includes(named)) {
          errs.push(`${name}["${topic}"] NO CONSUMER purpose must name the event ("${named}")`);
        }
        if (!ref.includes(NO_CONSUMER_DECISION_REF) && !ref.includes(NO_CONSUMER_DECISION_REF_2026_12_12)) {
          errs.push(`${name}["${topic}"] NO CONSUMER entry must cite "${NO_CONSUMER_DECISION_REF}" or "${NO_CONSUMER_DECISION_REF_2026_12_12}"`);
        }
      }
    }
  };
  check("PRODUCER_ONLY_ALLOWLIST", PRODUCER_ONLY_ALLOWLIST);
  check("CONSUMER_ONLY_ALLOWLIST", CONSUMER_ONLY_ALLOWLIST);
  check("PRODUCER_ONLY_PREFIX_ALLOWLIST", PRODUCER_ONLY_PREFIX_ALLOWLIST);
  return errs;
}
