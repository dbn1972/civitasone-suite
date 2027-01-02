"use client";

/**
 * Plain-language failure handling for the advances/claims writes.
 *
 * Wraps useFormError (status-aware catalogue copy + per-field messages) and
 * adds clerk-readable wording for the payroll-service domain codes the shared
 * catalogue does not know (SELF_SANCTION_FORBIDDEN, SELF_VERIFY_FORBIDDEN, ...).
 * Raw server text, HTTP statuses and codes are never shown.
 */
import { useCallback, useState } from "react";
import { useFormError } from "@/lib/useFormError";
import { PayrollApiError } from "./http";

const SELF = "Another officer needs to do this.";

export const PAYROLL_CODE_MESSAGES: Record<string, string> = {
  SELF_SANCTION_FORBIDDEN: `You can't sanction a request you filed or one that is for you. ${SELF}`,
  SELF_VERIFY_FORBIDDEN: `You can't verify a claim you submitted or one that is for you. ${SELF}`,
  SELF_DISBURSE_FORBIDDEN: `You can't disburse an advance you filed, sanctioned or one that is for you. ${SELF}`,
  MAKER_CHECKER: `This needs a decision from someone other than the person who made it. ${SELF}`,
  MAKER_CHECKER_VIOLATION: `This needs a decision from someone other than the person who made it. ${SELF}`,
  EMPLOYEE_NOT_IN_PAYROLL: "This employee is not in the current payroll, so a request can't be made for them yet.",
  PAY_LEVEL_UNAVAILABLE: "This employee's pay level is not recorded, so the entitlement can't be worked out. Ask HR to update the record.",
  NO_EMPLOYEE_RECORD: "Your login is not linked to an employee record. Ask HR to link it, then try again.",
  HRMS_UNAVAILABLE: "We can't confirm the employee record right now. Try again in a minute.",
  ADVANCE_TYPE_UNKNOWN: "That advance type is not available. Pick another type.",
  ADVANCE_NOT_ELIGIBLE: "This request does not meet the rules for the chosen advance type. Check the amount, the number of instalments and any advance of this type that is still running.",
  CLAIM_NOT_ADMISSIBLE: "This claim can't be accepted as entered. Check the entitlement preview for the reason.",
  SANCTION_EXCEEDS_REQUEST: "The sanctioned amount can't be more than the amount requested.",
  EXCEEDS_SANCTION_LIMIT: "The sanctioned amount is above the limit for this advance type.",
  TOO_MANY_INSTALMENTS: "That is more instalments than this advance type allows.",
  INTEREST_INSTALMENTS_REQUIRED: "This advance type bears interest, so enter at least one interest instalment.",
  ADVANCE_NOT_PENDING: "This advance has already been decided. Refresh to see its current state.",
  ADVANCE_NOT_SANCTIONABLE: "This advance can't be sanctioned in its current state. Refresh to see where it stands.",
  ADVANCE_NOT_DISBURSABLE: "This advance is not waiting to be disbursed. Refresh to see its current state.",
  ADVANCE_NOT_FORECLOSABLE: "Only a disbursed advance can be foreclosed. Refresh to see its current state.",
  CLAIM_NOT_PENDING: "This claim has already been decided. Refresh to see its current state.",
  CLAIM_NOT_SUBMITTED: "This claim is not waiting for verification. Refresh to see its current state.",
  CLAIM_NOT_VERIFIED: "This claim must be verified before it can be sanctioned. Refresh to see its current state.",
  CLAIM_NOT_SANCTIONED: "Only a sanctioned claim can have its payment recorded. Refresh to see its current state.",
  APPROVED_EXCEEDS_ENTITLEMENT: "The approved amount can't be more than the entitlement worked out for this claim.",
  NOTHING_ENTITLED: "Nothing is payable on this claim under the current rules, so it can't be sanctioned. Reject it instead.",
};

export function useWriteError(area: string) {
  const formError = useFormError(area);
  const [override, setOverride] = useState<string | null>(null);

  const clear = useCallback(() => {
    setOverride(null);
    formError.clear();
  }, [formError]);

  /** Returns the plain-language message for a caught failure and remembers it for display. */
  const handle = useCallback(
    async (err: unknown): Promise<string> => {
      if (err instanceof PayrollApiError) {
        const resolved = await formError.fromResponse(err.response, "save");
        const known = err.code ? PAYROLL_CODE_MESSAGES[err.code] : undefined;
        setOverride(known ?? null);
        return known ?? resolved.message;
      }
      setOverride(null);
      return formError.fromException("save", err).message;
    },
    [formError],
  );

  return {
    /** The message to show, or "" when there is no failure. */
    message: override ?? formError.message,
    fieldError: formError.fieldError,
    reference: formError.reference,
    handle,
    clear,
  };
}
