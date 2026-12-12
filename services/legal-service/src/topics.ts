export const COMMANDS = {
  caseCreate:           "legal.case.create",
  caseTypeCreate:       "legal.case_type.create",
  caseTypeSeedDefaults: "legal.case_type.seed_defaults",
  hearingCreate:        "legal.hearing.create",
  hearingAdjourn:       "legal.hearing.adjourn",
  orderRecord:          "legal.order.record",
  caseDispose:          "legal.case.dispose",
  noticeCreate:         "legal.notice.create",
  noticeRespond:        "legal.notice.respond",
  contractReviewCreate: "legal.contract_review.create",
  contractReviewClear:  "legal.contract_review.clear",
  settlementCreate:     "legal.settlement.create",
  opinionSeek:          "legal.opinion.seek",
  opinionDraft:         "legal.opinion.draft",
  opinionIssue:         "legal.opinion.issue",
  opinionSubmitApproval: "legal.opinion.submit_approval",
  counselBriefAssign:   "legal.counsel_brief.assign",
  filingRecord:         "legal.filing.record",
  reminderCreate:       "legal.reminder.create",
  advocateCreate:       "legal.advocate.create",
  attachmentRegister:   "legal.attachment.register",
  attachmentUploaded:   "legal.attachment.uploaded",
  attachmentSync:       "legal.attachment.sync",
  attachmentOpen:       "legal.attachment.open",
  documentCreate:       "legal.document.create",
  documentUpdate:       "legal.document.update",
  documentDelete:       "legal.document.delete",
  documentHoldApply:    "legal.document.hold_apply",
  documentHoldRelease:  "legal.document.hold_release",
  limitationCreate:     "legal.limitation.create",
  limitationUpdate:     "legal.limitation.update",
  limitationDelete:     "legal.limitation.delete",
  rtiApplicationCreate: "legal.rti.application.create",
  rtiTransfer:          "legal.rti.transfer",
  rtiThirdPartyConsult: "legal.rti.third_party_consult",
  rtiAdditionalFee:     "legal.rti.additional_fee",
  rtiRespond:           "legal.rti.respond",
  rtiAppealFile:        "legal.rti.appeal.file",
  rtiAppealOrder:       "legal.rti.appeal.order",
  rtiDisclosureLog:     "legal.rti.disclosure.log",
} as const;

export const EVENTS = {
  /** DEF-33: a legal matter (case) was created. payload: { id, sourceRefId, caseId, title, caseNo, court, caseTypeId }. Consumed by workflow's case registry. */
  matterCreated:          "legal.matter.created",
  /** DEF-58: a limitation rule crossed its 30/15/7-day alert threshold. payload: { ruleId, matterId, ruleType, deadline, daysRemaining, alertLabel }. */
  limitationAlert:        "legal.limitation.alert",
  caseDateSet:            "legal.case.date_set",
  contractReviewCleared:  "legal.contract_review.cleared",
  opinionIssued:          "legal.opinion.issued",
  counselBriefAssigned:   "legal.counsel_brief.assigned",
  filingRecorded:         "legal.filing.recorded",
  rtiTransferred:         "legal.rti.transferred",
  rtiResponded:           "legal.rti.responded",
} as const;

/** Topics consumed from other services (cross-service stitching) */
export const CONSUMED_EVENTS = {
  // eOffice decision callback for legal opinions raised into the approval backbone.
  opinionFileDecided: "legal.opinion.file_decided",
  // meeting-service board/committee free-text legal decision (Req 22.5). Opens a
  // PENDING_REVIEW triage item — see modules/board-intake/consumer.ts. Payload:
  // { decisionId, meetingId, text, authority?, effectiveDate?, committeeId? }.
  boardDecisionLegal: "meeting.decision.legal",
} as const;

export const SERVICE = "legal";
