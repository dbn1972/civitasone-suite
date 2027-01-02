"use client";

import { Button } from "@/app/_components/ds";
import { submitRequest, validateRequest } from "../_data/client";
import { useStCommand } from "../_data/useStCommand";
import { CommandNotice } from "./CommandNotice";

/**
 * Submit (draft -> submitted) and Check eligibility (runs the eligibility rules on a submitted request) for one
 * transfer request. The service enforces the same order; these only disable the step that can't apply yet.
 */
export function RequestActions({ requestId, status }: { requestId: string; status: string }) {
  const cmd = useStCommand();
  const canSubmit = status === "draft";
  const canValidate = status === "submitted";
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button variant="primary" disabled={cmd.isBusy || !canSubmit} onClick={() => void cmd.submit(() => submitRequest(requestId))}>
          Submit request
        </Button>
        <Button variant="secondary" disabled={cmd.isBusy || !canValidate} onClick={() => void cmd.submit(() => validateRequest(requestId))}>
          Check eligibility
        </Button>
      </div>
      <p style={{ fontSize: 12.5, color: "var(--ink2)" }}>
        {canSubmit ? "Submit the request first; eligibility is checked once it is submitted." : canValidate ? "Submitted. Check eligibility to record the result below." : "Nothing further to do on this request here."}
      </p>
      <CommandNotice cmd={cmd} />
    </div>
  );
}
