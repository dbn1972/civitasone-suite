import type { CommandStatus } from "./types";

/** Plain-language wording for a command the service rejected after accepting it (D-20 code). Never the raw code. */
const OUTCOME: Record<string, string> = {
  SOD_VIOLATION:
    "This can't be done by you: the approver must be a different person from whoever drafted the order, raised the request, or is being moved.",
  MAKER_CHECKER_VIOLATION:
    "This can't be done by you: the approver must be a different person from whoever drafted the order, raised the request, or is being moved.",
  INSUFFICIENT_AUTHORITY: "Your role doesn't carry the authority this movement needs. Ask an officer at the required level.",
  INVALID_STATE: "The record is no longer in a state where this step applies. Refresh and check its current status.",
  CYCLE_NOT_OPEN: "The transfer cycle isn't open. Open the cycle first.",
  CYCLE_NOT_FOUND: "That transfer cycle could not be found.",
  REQUEST_NOT_FOUND: "That transfer request could not be found.",
  REQUEST_NOT_ELIGIBLE: "The request isn't eligible yet. Run the eligibility check and resolve the reasons shown.",
  REQUEST_ALREADY_EXISTS: "This employee already has a request in this cycle.",
  REQUEST_REQUIRED: "A transfer request is needed before preferences can be recorded.",
  ORDER_NOT_FOUND: "That order could not be found.",
  ORDER_NOT_ISSUED: "The order hasn't been published yet.",
  ORDER_NOT_APPEALABLE: "This order can no longer be appealed.",
  APPEAL_WINDOW_EXPIRED: "The appeal window for this order has closed.",
  APPEAL_ALREADY_OPEN: "An appeal is already open against this order.",
  APPEAL_NOT_FOUND: "That appeal could not be found.",
  APPEAL_MODIFIED: "The appeal was already decided.",
  MODIFICATION_REQUIRED: "A modified outcome needs a replacement post and an effective date.",
  ASSIGNMENT_NOT_FOUND: "That assignment could not be found.",
  ASSIGNMENT_NOT_ACCEPTED: "The assignment must be accepted before an order can be generated.",
  RUN_NOT_FOUND: "That allocation run could not be found.",
  SCENARIO_NOT_FOUND: "That scenario could not be found.",
  SCENARIO_CYCLE_MISMATCH: "The scenario belongs to a different cycle.",
  NO_ELIGIBLE_REQUESTS: "There are no eligible requests in this cycle to allocate.",
  NO_DRAW_CANDIDATES: "No employee has ranked this post, so there is nothing to draw.",
  DRAW_ALREADY_EXECUTED: "A draw for this post has already been run.",
  PREFERENCE_ALREADY_SUBMITTED: "Preferences were already submitted for this request.",
  PREFERENCE_NOT_FOUND: "That preference list could not be found.",
  REVISED_ITEMS_REQUIRED: "A revised counselling outcome needs the revised preference list.",
  RELIEVING_NOT_FOUND: "That relieving record could not be found.",
  RELIEVING_RECORD_MISSING: "No pending relieving record exists for this order.",
  RELIEVED_BEFORE_EFFECTIVE_DATE: "The relieving date can't be before the order's effective date.",
  NOT_RELIEVED: "The employee must be relieved before joining can be recorded.",
  JOINING_NOT_FOUND: "That joining record could not be found.",
  JOINING_RECORD_MISSING: "No pending joining record exists for this order.",
  JOINED_BEFORE_RELIEVED: "The joining date can't be before the relieving date.",
  CHARGE_BEFORE_JOINING: "Charge can't be assumed before the joining date.",
  DISCIPLINARY_HOLD: "The employee is under a disciplinary hold and can't be moved.",
  TENURE_BELOW_MINIMUM: "The employee hasn't completed the minimum tenure in the current post.",
  SAME_DISTRICT: "An inter-district movement needs a different target district.",
  CADRE_NOT_DIFFERENT: "An inter-cadre movement needs a different target cadre.",
  TARGET_CADRE_MISSING: "Name the target cadre for an inter-cadre movement.",
  CADRE_CHANGE_CONSENT_MISSING: "Record the employee's consent for the change of cadre.",
  DEPUTATION_ORG_MISSING: "Name the borrowing organisation for a deputation.",
  DEPUTATION_PERIOD_INVALID: "Enter a valid deputation period in months.",
  DEPUTATION_LIEN_NOT_RETAINED: "A deputation must retain the employee's lien.",
  FOREIGN_SERVICE_TERMS_MISSING: "Add the foreign-service terms reference for this deputation.",
  MODULE_NOT_ENTITLED: "Transfers aren't enabled for this office.",
  FORBIDDEN: "You don't have permission to do this.",
};

export const GENERIC_REJECTED = "The change was not applied. Check the record's current state and try again.";

export function outcomeMessage(code: string | null | undefined): string {
  return (code && OUTCOME[code]) || GENERIC_REJECTED;
}

/** The message for a terminal non-success command, or null when it succeeded. */
export function failureOf(s: CommandStatus): string | null {
  return s.status === "succeeded" ? null : outcomeMessage(s.code);
}

/** HTTP-level (route) error codes the service answers synchronously, mapped to plain language. */
export function httpCodeMessage(code: string | null): string | null {
  if (!code) return null;
  if (code === "INSUFFICIENT_AUTHORITY" || code === "MAKER_CHECKER_VIOLATION" || code === "MODULE_NOT_ENTITLED") {
    return OUTCOME[code] ?? null;
  }
  if (code.endsWith("_NOT_FOUND")) return OUTCOME[code] ?? null;
  return null;
}
