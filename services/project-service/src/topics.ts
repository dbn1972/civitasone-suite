export const COMMANDS = {
  projectCreate:           "project.project.create",
  taskCreate:              "project.task.create",
  taskStatusUpdate:        "project.task.status",
  milestoneCreate:         "project.milestone.create",
  milestoneComplete:       "project.milestone.complete",
  schemeCreate:            "project.scheme.create",
  schemeComponentCreate:   "project.scheme_component.create",
  fundReleaseCreate:       "project.fund_release.create",
  fundReleaseDisburse:     "project.fund_release.disburse",
  fundReleaseApprove:      "project.fund_release.approve",
  fundReleaseReturn:       "project.fund_release.return",
  physicalProgressRecord:  "project.physical_progress.record",
  financialProgressRecord: "project.financial_progress.record",
  dprSubmit:               "project.dpr.submit",
  dprTransition:           "project.dpr.transition",
  ucSubmit:                "project.uc.submit",
  geoTag:                  "project.geo.tag",
  photoUpload:             "project.photo.upload",
  boardIntakeAccept:       "project.board_intake.accept",
  boardIntakeReject:       "project.board_intake.reject",
  evidenceAttach:          "project.evidence.attach",
  dependencyCreate:        "project.dependency.create",
  dependencyDelete:        "project.dependency.delete",
  baselineCreate:          "project.baseline.create",
  f3RouteWrite:            "project.f3.route_write",
  projectUpdate:           "project.project.update",
  taskUpdate:              "project.task.update",
  memberAdd:               "project.member.add",
  memberRemove:            "project.member.remove",
  memberRoleChange:        "project.member.role_change",
  escalationAct:           "project.escalation.act",
} as const;

export const EVENTS = {
  projectCreated:          "project.project.created",
  taskCreated:             "project.task.created",
  taskStatusUpdated:       "project.task.status_updated",
  /** Task updated (progress, assignment, dates) — consumed by ml-service for delay risk re-computation. */
  taskUpdated:             "project.task.updated",
  milestoneCompleted:      "project.milestone.completed",
  schemeCreated:           "project.scheme.created",
  fundReleaseApproved:     "project.fund_release.approved",
  // DEF-28: checker returned (rejected) a pending release; the allocation reservation is released.
  fundReleaseReturned:     "project.fund_release.returned",
  fundReleaseAllocationExceeded: "project.fund_release.allocation_exceeded",
  fundReleaseDisbursed:    "project.fund_release.disbursed",
  // GAP2-PROJECTS-FUND-RELEASES-07: separation-of-duties rejection — the actor
  // who created a fund release may not disburse it (money-out maker/checker).
  fundReleaseSodViolation: "project.fund_release.sod_violation",
  physicalProgressRecorded: "project.physical_progress.recorded",
  dprSubmitted:            "project.dpr.submitted",
  dprTransitioned:         "project.dpr.transitioned",
  ucSubmitted:             "project.uc.submitted",
  ucExpenditureExceeded:   "project.uc.expenditure_exceeded",
  geoTagged:               "project.geo.tagged",
  escalationActioned:      "project.escalation.actioned",
} as const;

/** Topics consumed from other services (cross-service stitching). */
export const CONSUMED_EVENTS = {
  // meeting-service board/committee free-text project decision (Req 22.4). Opens a
  // PENDING_REVIEW triage item — see modules/board-intake/consumer.ts. Payload:
  // { decisionId, meetingId, text, projectRef?, authority?, effectiveDate?, committeeId? }.
  boardDecisionProject: "meeting.decision.project",
  // S8 G7: payroll publishes per-project cost TOTALS (no employee id) when a run is approved or a
  // back-dated allocation is reclassified. Payload: { kind, sourceId, postings: [{ projectId, costMonth,
  // grossMinor, employerCostMinor, totalCostMinor, headcount }] } - see modules/staff-cost/consumer.ts.
  projectCostPosted: "payroll.project_cost.posted",
} as const;

export const SERVICE = "project";
