/**
 * Topic + event names owned by court-service. Naming: {service}.{entity}.{action}
 *
 * This file is the single source of truth for the court-service message contract.
 * - COMMANDS         — write intents published by routes (route → zod → queue.publish → 202)
 * - EVENTS           — domain facts published via the transactional outbox after a DB write
 * - CONSUMED_EVENTS  — events owned by OTHER services that court-service subscribes to
 *
 * Each entry carries a JSDoc payload contract describing the message body. All payloads are
 * wrapped in the standard CivitasOne CommandEnvelope (`{ messageId, tenantId, actorId,
 * correlationId, occurredAt, payload }`); the JSDoc below documents the `payload` shape only.
 *
 * Cross-service contract note (per steering docs): when a CONSUMED_EVENT contract changes, the
 * publisher's topics.ts and this file must be updated together. Consumers MUST tolerate unknown
 * additional fields (forward-compatible) and treat new optional fields as additive.
 *
 * _Requirements: 25.3, 22.6, 22.7_
 */

/**
 * Commands — write intents. Published by HTTP routes after zod validation; handled by consumers
 * which call markProcessed(tx, messageId) first, then write, then enqueue EVENTS.
 */
export const COMMANDS = {
  /** payload: { cnr?, caseType, filingNumber?, courtId, title, petitioners, respondents, actSection?, filedAt } */
  registerCase:               "court.case.register",
  /** payload: { caseId, version, to: CaseStatus, reason?, disposalType? } */
  updateCaseStatus:           "court.case.update_status",
  /** payload: { caseId, courtId, scheduledAt, purpose?, benchId?, judgeIds? } */
  scheduleHearing:            "court.hearing.schedule",
  /** payload: { hearingId, reason, nextDate, expectedVersion } — §20 adjourn a hearing */
  adjournHearing:             "court.hearing.adjourn",
  /** payload: { hearingId, outcome, notes?, expectedVersion } — §20 record held/cancelled */
  recordHearingOutcome:       "court.hearing.record_outcome",
  /** payload: { caseId, hearingId?, orderType, text, judgeIds?, effectiveDate? } */
  recordOrder:                "court.order.record",
  /** payload: { caseId, filingType, filedBy, documentIds?, feePaid? } */
  submitFiling:               "court.filing.submit",
  /** payload: { courtId, forDate, benchId? } — materialize the cause-list for a court/day */
  generateCauseList:          "court.causelist.generate",
  /** payload: { id, courtId, listDate, benchId?, listType? } — list a case onto a slot */
  listCaseOnCauseList:        "court.causelist.list_case",
  /** §13 registry scrutiny + defect management */
  recordScrutiny:             "court.scrutiny.record",
  raiseDefect:                "court.defect.raise",
  resolveDefect:              "court.defect.resolve",
  /** payload: { scrutinyId, status, expectedVersion } — §13 resolve a scrutiny */
  resolveScrutiny:            "court.scrutiny.resolve",
  /** §21 issuance + service of process */
  issueNotice:                "court.notice.issue",
  recordService:              "court.notice.serve",
  updateNoticeStatus:         "court.notice.update_status",
  /** §26 execution + compliance monitoring */
  createDirection:            "court.compliance.direct",
  updateCompliance:           "court.compliance.update",
  /** §25 appeal / revision / review */
  fileAppeal:                 "court.appeal.file",
  registerAppeal:             "court.appeal.register",
  decideAppeal:               "court.appeal.decide",
  withdrawAppeal:             "court.appeal.withdraw",
  /** §14/§15 parties + advocates (PII encrypted at rest) */
  addParty:                   "court.party.add",
  updateAdvocate:             "court.party.update_advocate",
  /** payload: { caseId, surface, roles, parties: [{ id, fields }] } — audit of an unmasked party-identity reveal (owner decision #32). Carries ids/field names only, never PII. */
  partyRevealAudit:           "court.party.reveal_audit",
  /** §22 evidence + exhibits (SHA-256 tamper-evidence) */
  submitEvidence:             "court.evidence.submit",
  ruleOnEvidence:             "court.evidence.rule",
  // ── evidence integrity (0031): custody, hold, objection, version, seal, DSC, disposal, access audit ──
  recordEvidenceCustody:      "court.evidence.custody_record",
  transferEvidenceCustody:    "court.evidence.custody_transfer",
  placeEvidenceLegalHold:     "court.evidence.hold_place",
  releaseEvidenceLegalHold:   "court.evidence.hold_release",
  raiseEvidenceObjection:     "court.evidence.objection_raise",
  decideEvidenceObjection:    "court.evidence.objection_decide",
  addEvidenceVersion:         "court.evidence.version_add",
  sealEvidence:               "court.evidence.seal",
  unsealEvidence:             "court.evidence.unseal",
  classifyEvidence:           "court.evidence.classify",
  signEvidenceDsc:            "court.evidence.dsc_sign",
  disposeEvidence:            "court.evidence.dispose",
  /** payload: { surface, evidenceIds, caseId? } — §41 audit of view/download/export; ids only, never content. */
  recordEvidenceAccess:       "court.evidence.access_audit",
  /** §23/§35.5 order issuance — maker-checker + DSC; AI never issues */
  submitOrderForApproval:     "court.order.submit_approval",
  approveAndIssueOrder:       "court.order.approve_issue",
  sendBackOrder:              "court.order.send_back",
  recallOrder:                "court.order.recall",
  /** §47 config/metadata keystone — nothing hardcoded */
  setConfig:                  "court.config.set",
  deactivateConfig:           "court.config.deactivate",
  /** §30 certified copies — apply, pay, issue */
  requestCertifiedCopy:       "court.copy.request",
  transitionCertifiedCopy:    "court.copy.transition",
  /** revenue land subject — parcels in dispute */
  addParcel:                  "court.parcel.add",
  updateParcel:               "court.parcel.update",
  /** public case-status directory (OTP/captcha/open configurable) */
  publishEstablishment:       "court.public.publish_establishment",
  /** payload: { id, name, courtType, jurisdiction?, establishmentCode?, parentCourtId?, address? } — §7 court master */
  createCourt:                "court.court.create",
  /** payload: { id, courtId, name, presidingJudgeId?, benchType? } — §5.2 bench under a court */
  createBench:                "court.bench.create",
  /** §9.4/§25.1 limitation & SLA engine */
  /** payload: { caseId, triggerKind, triggerDate?, clockId } — compute/refresh a limitation clock */
  computeLimitation:          "court.limitation.compute",
  /** payload: { condonationId, clockId, caseId, reason, daysSought } — file a delay-condonation application */
  fileCondonation:            "court.condonation.file",
  /** payload: { condonationId, decision, grantedDays?, waive?, remarks?, expectedVersion } — maker-checker decision */
  decideCondonation:          "court.condonation.decide",
  /** payload: { caseId, action: pause|resume, reason? } — manual SLA pause/resume (e.g. stay order) */
  transitionSla:              "court.sla.transition",
  /** payload: { reservedOrderId, newExpectedDate, extensionRef, expectedVersion } — extend a reserved order's limit */
  extendReservedOrder:        "court.reserved.extend",
  /** payload: { asOf, expiryWarningDays? } — sweep running clocks/SLAs/reservations for expiry/breach/overdue */
  sweepLimitationSla:         "court.limitation_sla.sweep",
  /** §20 adjournment management */
  /** payload: { adjournmentId, hearingId, caseId, requestedByKind, requestingPartyId, reason, supportingDocRef, delayAttribution, requestDate, hearingDate, previousAdjournmentCount } — record a request */
  requestAdjournment:         "court.adjournment.request",
  /** payload: { adjournmentId, reason?, supportingDocRef?, delayAttribution?, expectedVersion } — amend an undecided request */
  amendAdjournment:           "court.adjournment.amend",
  /** payload: { adjournmentId, decision, nextHearingDate?, costImposedMinor?, delayAttribution?, officerRemarks?, expectedVersion, asOf } — maker-checker decision */
  decideAdjournment:          "court.adjournment.decide",
  /** §7/§17.4/§18 working calendar master */
  /** payload: { id, courtId?, holidayDate, name, scope, recurringAnnual } — create a holiday */
  createHoliday:              "court.calendar.holiday.create",
  /** payload: { id, expectedVersion, holidayDate?, name?, scope?, recurringAnnual? } — amend a holiday */
  updateHoliday:              "court.calendar.holiday.update",
  /** payload: { id, expectedVersion } — retire a holiday (soft: active=false) */
  deactivateHoliday:          "court.calendar.holiday.deactivate",
  /** payload: { id, courtId?, name, startDate, endDate } — create a vacation range */
  createVacation:             "court.calendar.vacation.create",
  /** payload: { id, expectedVersion, name?, startDate?, endDate? } — amend a vacation range */
  updateVacation:             "court.calendar.vacation.update",
  /** payload: { id, expectedVersion } — retire a vacation range (soft: active=false) */
  deactivateVacation:         "court.calendar.vacation.deactivate",
  /** payload: { id, courtId?, weeklyOffDays, rolloverEnabled, expectedVersion? } — upsert weekly-off config */
  upsertCalendarConfig:       "court.calendar.config.upsert",
  /** §8 court officer & staff master + officer<->court mapping history */
  /** payload: { id, officerCode, fullName, designation, userId?, employeeRef?, email?, phone?, dscRef?, activeFrom?, activeTo? } */
  registerOfficer:            "court.officer.register",
  /** payload: { id, expectedVersion, ...changed officer master fields } */
  updateOfficer:              "court.officer.update",
  /** payload: { id, expectedVersion, today } — soft-deactivate (refused while the officer holds an open assignment) */
  deactivateOfficer:          "court.officer.deactivate",
  /** payload: { id, expectedVersion } — re-activate a deactivated officer */
  reactivateOfficer:          "court.officer.reactivate",
  /** payload: { id, officerId, courtId, designation, assignmentType, effectiveFrom, effectiveTo?, delegatedByOfficerId?, ...detail } */
  assignOfficer:              "court.officer.assign",
  /** payload: { id, expectedVersion, effectiveTo, reason? } — close an assignment (history kept) */
  endOfficerAssignment:       "court.officer.assignment.end",
  /** payload: { id, expectedVersion, newId, toCourtId, designation?, effectiveFrom, effectiveTo?, ...detail } — close + open */
  transferOfficer:            "court.officer.transfer",
  /** payload: { id (substitute assignment), coveredAssignmentId, substituteOfficerId, designation?, effectiveFrom, effectiveTo?, ...detail } */
  setOfficerSubstitute:       "court.officer.substitute.set",
  /** §7/§17.2/§18 court-room master */
  /** payload: { id, courtId, roomCode, name, roomType, capacity, building?, floor?, location?, vcEnabled, facilities, openingTime?, closingTime? } — create a room */
  createRoom:                 "court.room.create",
  /** payload: { id, expectedVersion, ...changed room fields } — amend a room (incl. active <-> under_maintenance) */
  updateRoom:                 "court.room.update",
  /** payload: { id, expectedVersion } — decommission a room (soft, terminal) */
  deactivateRoom:             "court.room.deactivate",
  /** payload: { id, roomId, kind, reason, startAt, endAt } — set a maintenance/event blackout window */
  createRoomBlackout:         "court.room.blackout.create",
  /** payload: { id, roomId, expectedVersion } — cancel a blackout window (soft: active=false) */
  cancelRoomBlackout:         "court.room.blackout.cancel",
  /** §31 court fee management — ALL money fields are decimal-digit STRINGS of whole paise (BigInt is not JSON-safe) */
  /** payload: { id, feeType, caseType?, courtId?, action?, label, calcMethod, baseMinor, unitMinor, rateBps, minMinor, maxMinor?, effectiveFrom, effectiveTo? } */
  createFeeSchedule:          "court.fee.schedule.create",
  /** payload: { id, expectedVersion, label?, calcMethod?, baseMinor?, unitMinor?, rateBps?, minMinor?, maxMinor?, effectiveTo?, active? } */
  amendFeeSchedule:           "court.fee.schedule.amend",
  /** payload: { id, caseId?, refType, refId?, feeType, caseType?, courtId?, action?, quantity, claimValueMinor?, asOf } — server recomputes the fee */
  assessFee:                  "court.fee.assess",
  /** payload: { paymentId, assessmentId, amountMinor, mode, paymentRef, treasuryRef?, paidAt } — record a payment + issue the e-receipt */
  recordFeePayment:           "court.fee.payment.record",
  /** payload: { paymentId, statementMinor, treasuryRef?, expectedVersion } — reconcile a payment against the treasury/bank statement */
  reconcileFeePayment:        "court.fee.payment.reconcile",
  /** payload: { id, assessmentId, kind: exemption|waiver|refund, basis, reason, amountMinor?, paymentId? } — maker request */
  requestFeeAdjustment:       "court.fee.adjustment.request",
  /** payload: { id, decision: approved|rejected, remarks?, expectedVersion } — checker decision (decider != requester) */
  decideFeeAdjustment:        "court.fee.adjustment.decide",
  /** §29 mediation & settlement */
  /** payload: { id, caseId, referredBy, referralDate, referralReason, referralMode, lokAdalatRef? } — refer a case to mediation */
  referMediation:             "court.mediation.refer",
  /** payload: { id, expectedVersion, mediatorRefType, mediatorRefId, mediatorActorId, mediatorName? } — assign the mediator (by id) */
  assignMediator:             "court.mediation.assign_mediator",
  /** payload: { id, partyId, partyActorId?, decision, decidedOn } — per-party consent */
  recordMediationConsent:     "court.mediation.consent.record",
  /** payload: { id, sessionId, sessionDate, mode, locationRef?, status, attendedPartyIds, mediatorAttended, outcome? } */
  recordMediationSession:     "court.mediation.session.record",
  /** payload: { id, sessionId, expectedVersion, status?, attendedPartyIds?, mediatorAttended?, outcome? } */
  updateMediationSession:     "court.mediation.session.update",
  /** payload: { id, noteId, sessionId?, visibility, bodyEnc } — CONFIDENTIAL note; bodyEnc is CIPHERTEXT */
  addMediationNote:           "court.mediation.note.add",
  /** payload: { id, expectedVersion, settlementSummary, settlementAmountMinor?, settlementDate, lokAdalatRef? } */
  settleMediation:            "court.mediation.settle",
  /** payload: { id, expectedVersion, failureReasonCode } */
  failMediation:              "court.mediation.fail",
  /** payload: { id, expectedVersion } — return the case to the bench */
  returnMediationToCourt:     "court.mediation.return",
  /** payload: { id, expectedVersion } — hand the settlement to the order module for a compromise decree */
  referMediationCompromise:   "court.mediation.compromise.refer",
  /** payload: { id, scope, count } — access-audit of a confidential-note read (NEVER the content) */
  auditMediationNotesRead:    "court.mediation.notes.read_audit",
  /** §16 case allocation */
  /** payload: { allocationId, caseId, method, candidates, facts, manualOfficerId?, seed? } — allocate a case (seed is logged for `random`) */
  allocateCase:               "court.allocation.allocate",
  /** payload: { allocationId, decision: approve|reject, remarks?, expectedVersion } — maker-checker decision on a manual allocation */
  decideAllocation:           "court.allocation.decide",
  /** payload: { allocationId, toOfficerId, toCourtId?, toBenchId?, reason, orderRef, expectedVersion } — transfer order */
  transferAllocation:         "court.allocation.transfer",
  /** payload: { allocationId, recusalId, reason, method, candidates, facts, manualOfficerId?, seed?, expectedVersion } — recusal + re-allocation */
  recuseAllocation:           "court.allocation.recuse",
  /** payload: { id, officerId, subjectKind, subjectRef, reason } — declare a conflict-of-interest rule */
  declareConflict:            "court.allocation.conflict.declare",
  /** payload: { id, expectedVersion } — withdraw (deactivate) a conflict-of-interest rule */
  withdrawConflict:           "court.allocation.conflict.withdraw",
} as const;

/**
 * Events — domain facts emitted via the transactional outbox after a successful DB write.
 * Consumed by Audit_Service, Analytics_Service, Notification_Service, and other services.
 * All event payloads include at minimum: { caseId?, tenantId, occurredAt } plus the fields below.
 */
export const EVENTS = {
  /** payload: { caseId, id, sourceRefId, title, cnrNumber, courtId, status, metadata } — id/sourceRefId/title feed workflow's case registry (DEF-16) */
  caseRegistered:             "court.case.registered",
  /** payload: { caseId, from, to, reason?, disposalType? } */
  caseStatusChanged:          "court.case.status_changed",
  /** payload: { caseId, hearingId, courtId, scheduledAt, purpose? } */
  hearingScheduled:           "court.hearing.scheduled",
  /** payload: { hearingId, nextDate, reason } */
  hearingAdjourned:           "court.hearing.adjourned",
  /** payload: { hearingId, outcome } */
  hearingConcluded:           "court.hearing.concluded",
  /** payload: { caseId, orderId, orderType, effectiveDate? } */
  orderRecorded:              "court.order.recorded",
  /** payload: { caseId, filingId, filingType, filedBy } */
  filingSubmitted:            "court.filing.submitted",
  /** payload: { courtId, causeListId, forDate, itemCount } */
  causeListGenerated:         "court.causelist.generated",
  /** payload: { causeListId, caseId, slot, courtroom } */
  causeListItemAdded:         "court.causelist.item_added",
  scrutinyRecorded:           "court.scrutiny.recorded",
  /** payload: { scrutinyId, status } */
  scrutinyResolved:           "court.scrutiny.resolved",
  defectRaised:               "court.defect.raised",
  defectResolved:             "court.defect.resolved",
  noticeIssued:               "court.notice.issued",
  noticeServiceRecorded:      "court.notice.service_recorded",
  noticeStatusChanged:        "court.notice.status_changed",
  complianceDirected:         "court.compliance.directed",
  complianceUpdated:          "court.compliance.updated",
  appealFiled:                "court.appeal.filed",
  appealStatusChanged:        "court.appeal.status_changed",
  partyAdded:                 "court.party.added",
  advocateUpdated:            "court.party.advocate_updated",
  evidenceSubmitted:          "court.evidence.submitted",
  evidenceRuled:              "court.evidence.ruled",
  evidenceCustodyRecorded:    "court.evidence.custody_recorded",
  evidenceLegalHoldPlaced:    "court.evidence.legal_hold_placed",
  evidenceLegalHoldReleased:  "court.evidence.legal_hold_released",
  evidenceObjectionRaised:    "court.evidence.objection_raised",
  evidenceObjectionRuled:     "court.evidence.objection_ruled",
  evidenceSealed:             "court.evidence.sealed",
  evidenceUnsealed:           "court.evidence.unsealed",
  evidenceClassified:         "court.evidence.classified",
  evidenceRedacted:           "court.evidence.redacted",
  evidenceVersionAdded:       "court.evidence.version_added",
  evidenceDscSigned:          "court.evidence.dsc_signed",
  evidenceDisposed:           "court.evidence.disposed",
  evidenceAccessed:           "court.evidence.accessed",
  orderPendingApproval:       "court.order.pending_approval",
  orderIssued:                "court.order.issued",
  orderSentBack:              "court.order.sent_back",
  orderRecalled:              "court.order.recalled",
  configSet:                  "court.config.set_done",
  configDeactivated:          "court.config.deactivated",
  certifiedCopyRequested:     "court.copy.requested",
  certifiedCopyTransitioned:  "court.copy.transitioned",
  parcelAdded:                "court.parcel.added",
  parcelUpdated:              "court.parcel.updated",
  establishmentPublished:     "court.public.establishment_published",
  /** payload: { courtId, courtType, name } */
  courtRegistered:            "court.court.registered",
  /** payload: { benchId, courtId, name } */
  benchRegistered:            "court.bench.registered",
  /** §9.4 payload: { caseId, clockId, triggerKind, triggerDate, periodDays, dueDate, rawDueDate, rolledOver } */
  limitationComputed:         "court.limitation.computed",
  /** payload: { caseId, clockId, dueDate, daysRemaining } */
  limitationExpiring:         "court.limitation.expiring",
  /** payload: { caseId, clockId, dueDate, expiredOn } */
  limitationExpired:          "court.limitation.expired",
  /** payload: { caseId, clockId, condonationId, daysSought } */
  delayCondonationFiled:      "court.condonation.filed",
  /** payload: { caseId, clockId, condonationId, grantedDays, waived, newDueDate } */
  delayCondonationApproved:   "court.condonation.approved",
  /** payload: { caseId, clockId, condonationId } */
  delayCondonationRejected:   "court.condonation.rejected",
  /** §20 payload: { adjournmentId, caseId, hearingId, requestedByKind, delayAttribution, previousAdjournmentCount, alertFlags } */
  adjournmentRequested:       "court.adjournment.requested",
  /** §20 payload: { adjournmentId, caseId, hearingId, nextHearingDate, delayDays, costImposedMinor (paise string), delayAttribution, impact: { slaTargetDate, slaBreachProjected, limitationDueDate, limitationAtRisk, ... }, alertFlags } — IMPACT is a projection; no clock is mutated */
  adjournmentApproved:        "court.adjournment.approved",
  /** §20 payload: { adjournmentId, caseId, hearingId } — remarks are free text (PII risk) and stay in the row + audit trail only */
  adjournmentRejected:        "court.adjournment.rejected",
  /** §20 payload: { adjournmentId, caseId, hearingId, costImposedMinor (paise string), delayAttribution } */
  adjournmentCostImposed:     "court.adjournment.cost_imposed",
  /** §20 alert payload: { adjournmentId, caseId, previousApprovedCount, maxPerCase } */
  adjournmentLimitExceeded:   "court.adjournment.limit_exceeded",
  /** §20 alert payload: { adjournmentId, caseId, nextHearingDate, slaBreachProjected, slaTargetDate, limitationAtRisk, limitationDueDate } */
  adjournmentDisposalAtRisk:  "court.adjournment.disposal_at_risk",
  /** payload: { caseId, slaId, slaKind, targetDate, pausedSince, reason } */
  slaPaused:                  "court.sla.paused",
  /** payload: { caseId, slaId, slaKind, targetDate, resumedOn, pausedTotalDays } */
  slaResumed:                 "court.sla.resumed",
  /** payload: { caseId, slaId, slaKind, targetDate, ... } */
  slaBreached:                "court.sla.breached",
  /** §24 payload: { caseId, reservedOrderId, reservedOn, expectedPronouncementDate, maxDays } */
  orderReserved:              "court.order.reserved",
  /** payload: { caseId, reservedOrderId, expectedPronouncementDate, overdueByDays } */
  reservedOrderOverdue:       "court.order.reserved_overdue",
  /** payload: { caseId, reservedOrderId, expectedPronouncementDate, extensionRef } */
  reservedOrderExtended:      "court.order.reserved_extended",
  /** payload: { caseId, reservedOrderId, pronouncedOn, late } */
  reservedOrderPronounced:    "court.order.reserved_pronounced",
  /** §7/§17.4 payload: { holidayId, courtId, holidayDate, name, scope, recurringAnnual, action: created|updated } */
  calendarHolidaySaved:       "court.calendar.holiday_saved",
  /** payload: { holidayId, courtId } */
  calendarHolidayDeactivated: "court.calendar.holiday_deactivated",
  /** payload: { vacationId, courtId, name, startDate, endDate, action: created|updated } */
  calendarVacationSaved:      "court.calendar.vacation_saved",
  /** payload: { vacationId, courtId } */
  calendarVacationDeactivated:"court.calendar.vacation_deactivated",
  /** payload: { configId, courtId, weeklyOffDays, rolloverEnabled } */
  calendarConfigSaved:        "court.calendar.config_saved",
  /** §8 payload: { officerId, officerCode, designation, action: registered|updated } (no name/contact — PII-free) */
  officerRegistered:          "court.officer.registered",
  officerUpdated:             "court.officer.updated",
  /** payload: { officerId, officerCode } */
  officerDeactivated:         "court.officer.deactivated",
  officerReactivated:         "court.officer.reactivated",
  /** payload: { assignmentId, officerId, courtId, designation, assignmentType, effectiveFrom, effectiveTo } (regular | delegation) */
  officerAssigned:            "court.officer.assigned",
  /** payload: { assignmentId, officerId, courtId, designation, effectiveFrom, effectiveTo, parentAssignmentId? } */
  officerAdditionalChargeSet: "court.officer.additional_charge_set",
  /** payload: { assignmentId, officerId, courtId, effectiveTo, endReason: "ended" } */
  officerAssignmentEnded:     "court.officer.assignment_ended",
  /** payload: { officerId, fromAssignmentId, toAssignmentId, fromCourtId, toCourtId, designation, effectiveFrom } */
  officerTransferred:         "court.officer.transferred",
  /** payload: { assignmentId, coveredAssignmentId, coveredOfficerId, substituteOfficerId, courtId, designation, effectiveFrom, effectiveTo } */
  officerSubstituteSet:       "court.officer.substitute_set",
  /** §7/§17.2 payload: { roomId, courtId, roomCode, name, roomType, capacity, vcEnabled, status } */
  roomCreated:                "court.room.created",
  /** payload: { roomId, courtId, roomCode, changed: string[], status, previousStatus } */
  roomUpdated:                "court.room.updated",
  /** payload: { roomId, courtId, roomCode } */
  roomDeactivated:            "court.room.deactivated",
  /** payload: { blackoutId, roomId, courtId, kind, reason, startAt, endAt, action: created|cancelled } */
  roomBlackoutSet:            "court.room.blackout_set",
  /** §31 payload: { scheduleId, feeType, caseType, courtId, action, calcMethod, effectiveFrom, effectiveTo, active, mode: created|amended } (paise as strings) */
  feeScheduleSaved:           "court.fee.schedule_saved",
  /** payload: { assessmentId, caseId, feeType, scheduleId, grossMinor, netMinor } (paise as strings) */
  feeAssessed:                "court.fee.assessed",
  /** payload: { assessmentId, paymentId, caseId, amountMinor, mode, paymentRef, treasuryRef, receiptNo, paidAt, assessmentStatus } — the treasury/revenue hand-off fact */
  feePaid:                    "court.fee.paid",
  /** payload: { paymentId, assessmentId, receiptNo, amountMinor, mode, issuedAt } */
  feeReceiptIssued:           "court.fee.receipt_issued",
  /** payload: { assessmentId, adjustmentId, caseId, basis, approvedMinor, netMinor } */
  feeExempted:                "court.fee.exempted",
  /** payload: { assessmentId, adjustmentId, caseId, basis, approvedMinor, netMinor } */
  feeWaived:                  "court.fee.waived",
  /** payload: { assessmentId, adjustmentId, paymentId, caseId, basis, approvedMinor, treasuryRef } — treasury refund hand-off fact */
  feeRefunded:                "court.fee.refunded",
  /** payload: { paymentId, assessmentId, reconciliationStatus: matched|mismatched, paymentMinor, statementMinor, treasuryRef } */
  feeReconciled:              "court.fee.reconciled",
  /** §29 payload: { mediationId, caseId, referralMode, referralDate } */
  mediationReferred:          "court.mediation.referred",
  /** payload: { mediationId, caseId, mediatorRefType, mediatorRefId } */
  mediationMediatorAssigned:  "court.mediation.mediator_assigned",
  /** payload: { mediationId, caseId, partyId, decision, decidedOn } */
  mediationConsented:         "court.mediation.consented",
  /** payload: { mediationId, caseId, sessionId, sessionNo, status, mode, outcome } — NO free text, NO note content */
  mediationSessionRecorded:   "court.mediation.session_recorded",
  /** payload: { mediationId, caseId, settlementAmountMinor (decimal string, paise)|null, settlementDate, lokAdalatRef } */
  mediationSettled:           "court.mediation.settled",
  /** payload: { mediationId, caseId, failureReasonCode } */
  mediationFailed:            "court.mediation.failed",
  /** payload: { mediationId, caseId, fromStatus } */
  mediationReturnedToCourt:   "court.mediation.returned_to_court",
  /** payload: { mediationId, caseId, settlementSummary, settlementAmountMinor (string)|null, settlementDate } — the order module creates the decree */
  mediationCompromiseReferred:"court.mediation.compromise_referred",
  /** §16/§45 CaseAllocated payload: { allocationId, caseId, method, officerId, courtId, benchId, decisionId, kind: allocated|reallocated|manual_approved } */
  allocationAllocated:        "court.allocation.allocated",
  /** payload: { caseId, fromAllocationId, toAllocationId, fromOfficerId, toOfficerId, toCourtId, toBenchId, orderRef, reason, decisionId } */
  allocationTransferred:      "court.allocation.transferred",
  /** payload: { caseId, allocationId, recusalId, officerId, reason, reallocationId } */
  allocationRecused:          "court.allocation.recused",
  /** payload: { conflictId, officerId, subjectKind, subjectRef, action: declared|withdrawn } */
  allocationConflictDeclared: "court.allocation.conflict_declared",
  /**
   * Cross-service integration-out topic consumed by notification-service (NOT owned
   * or subscribed by court-service). Published fire-and-forget by public-lookup to
   * dispatch the case-status OTP SMS. payload: { channel, to, template, otp }
   */
  notificationSend:           "notification.send",
} as const;

/**
 * Consumed events — owned by other services. court-service subscribes to these to stitch
 * cross-service behavior. Consumers MUST be idempotent and tolerate unknown extra fields.
 *
 * Cross-service contracts (payload shapes as guaranteed by the publishing service):
 */
export const CONSUMED_EVENTS = {} as const;

/** Service identifier — first segment of every owned topic name. */
export const SERVICE = "court";
