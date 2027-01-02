/**
 * Topic + event names owned by smarttransfer-service.
 *
 * Convention (docs/ARCHITECTURE.md §4): commands are `{service}.{aggregate}.{action}`, events are
 * `{service}.{aggregate}.{past}`.
 *
 * M01 wired cycle create. M02+ (this file) wires the full transfer lifecycle: request -> preference /
 * counselling / draw -> scenario & run -> assignment -> order (maker-checker) -> relieving -> joining
 * -> appeal. Every command below is an internal single-consumer command (route -> 202 -> this service's
 * worker); only `run.requested` / `solve.requested` are frozen cross-service contracts (C0 pack).
 *
 * The emitted `smarttransfer.*` domain events are the FROZEN contracts in
 * packages/events/src/contracts/smarttransfer. Their named consumers (audit-service, notification-
 * service) do not subscribe yet, so each is registered in the cross-service-events PRODUCER_ONLY_ALLOWLIST
 * (NO CONSUMER audit/status facts, or PLANNED hand-offs tracked in docs/ORPHAN-EVENTS-FOLLOWUP.md).
 * Audit facts additionally ride `audit.event.record` (consumed today).
 */
export const COMMANDS = {
  createCycle: "smarttransfer.cycle.create",
  openCycle: "smarttransfer.cycle.open",
  createRequest: "smarttransfer.request.create",
  submitRequest: "smarttransfer.request.submit",
  validateRequest: "smarttransfer.request.validate",
  submitPreference: "smarttransfer.preference.submit",
  counselPreference: "smarttransfer.preference.counsel",
  executeDraw: "smarttransfer.draw.execute",
  createScenario: "smarttransfer.scenario.create",
  /** Frozen cross-service command (C0 pack): the run coordinator. Consumer: this service. */
  runRequested: "smarttransfer.run.requested",
  /**
   * Frozen cross-service command (C0 pack). The contract names `allocation-solver` as consumer; that
   * service does not exist yet (D-ST-05/06 OPEN), so this service subscribes with its in-process
   * deterministic reference solver. When the external solver lands, drop the local subscription.
   */
  solveRequested: "smarttransfer.solve.requested",
  acceptAssignment: "smarttransfer.assignment.accept",
  overrideAssignment: "smarttransfer.assignment.override",
  lockAssignment: "smarttransfer.assignment.lock",
  generateOrder: "smarttransfer.order.generate",
  approveOrder: "smarttransfer.order.approve",
  rejectOrder: "smarttransfer.order.reject",
  publishOrder: "smarttransfer.order.publish",
  cancelOrder: "smarttransfer.order.cancel",
  recordRelieving: "smarttransfer.relieving.record",
  recordJoining: "smarttransfer.joining.record",
  submitAppeal: "smarttransfer.appeal.submit",
  decideAppeal: "smarttransfer.appeal.decide",
} as const;

/** Domain events this service OWNS and EMITS (frozen contracts, enforce mode). */
export const EVENTS = {
  requestSubmitted: "smarttransfer.request.submitted",
  preferenceSubmitted: "smarttransfer.preference.submitted",
  scenarioCreated: "smarttransfer.scenario.created",
  runCompleted: "smarttransfer.run.completed",
  runFailed: "smarttransfer.run.failed",
  assignmentProposed: "smarttransfer.assignment.proposed",
  evidenceRecorded: "smarttransfer.evidence.recorded",
  orderDrafted: "smarttransfer.order.drafted",
  orderIssued: "smarttransfer.order.issued",
  orderCancelled: "smarttransfer.order.cancelled",
  relievingRecorded: "smarttransfer.relieving.recorded",
  joiningRecorded: "smarttransfer.joining.recorded",
  appealSubmitted: "smarttransfer.appeal.submitted",
  appealDecided: "smarttransfer.appeal.decided",
} as const;

export const CONSUMED_EVENTS = {} as const;

export const SERVICE = "smarttransfer";

/** Module key in the composition registry (ST-M01-03). */
export const MODULE_KEY = "smarttransfer";
