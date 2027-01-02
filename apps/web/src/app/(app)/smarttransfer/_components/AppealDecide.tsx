"use client";

import { useState } from "react";
import { DateInput, Field, Input, Select } from "@/app/_components/ds";
import { decideAppeal } from "../_data/client";
import { decideSchema } from "../_data/schemas";
import { useStCommand } from "../_data/useStCommand";
import { AUTHORITY_LABEL, canDecideAppeal } from "../_roles";
import { CommandNotice } from "./CommandNotice";
import { FormModal } from "./FormModal";
import { PostField } from "./PostField";
import { zodFieldErrors } from "./forms";

/**
 * Decide an appeal. It must be decided by an authority ABOVE the one that approved the order (an appointing
 * authority can't overturn a cadre controlling authority); the button is disabled for lower roles as a hint and the
 * service is the authority. The decider must also not be the order's maker, requester or the employee.
 */
export function AppealDecide({
  appealId,
  status,
  requiredAuthority,
  roles,
  isSelf,
}: {
  appealId: string;
  status: string;
  requiredAuthority: string | null;
  roles: string[];
  isSelf: boolean;
}) {
  const cmd = useStCommand();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ outcome: "upheld", reasonCode: "", modifiedPostId: "", effectiveDate: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const undecided = status === "submitted";
  const allowed = canDecideAppeal(roles, requiredAuthority);
  const levelLabel = AUTHORITY_LABEL[requiredAuthority ?? "appointing_authority"] ?? "the approving authority";

  function submit() {
    const modified = f.outcome === "modified";
    const parsed = decideSchema.safeParse({
      outcome: f.outcome,
      reasonCode: f.reasonCode,
      ...(modified && f.modifiedPostId.trim() ? { modifiedPostId: f.modifiedPostId.trim() } : {}),
      ...(modified && f.effectiveDate ? { effectiveDate: f.effectiveDate } : {}),
    });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error));
    setErrors({});
    setOpen(false);
    void cmd.submit(() => decideAppeal(appealId, parsed.data));
  }

  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div>
        <FormModal triggerLabel="Decide appeal" title="Decide this appeal" open={open} setOpen={setOpen} onSubmit={submit} submitLabel="Record decision" busy={cmd.isBusy} triggerDisabled={!undecided || !allowed || isSelf}>
          <Field label="Decision" required error={errors.outcome}>
            <Select value={f.outcome} onChange={(e) => setF((p) => ({ ...p, outcome: e.target.value }))}>
              <option value="upheld">Upheld: the order stands</option>
              <option value="modified">Modified: a different post</option>
              <option value="rejected">Rejected: the appeal fails</option>
            </Select>
          </Field>
          <Field label="Reason" required error={errors.reasonCode} hint="A short reason code, up to 64 characters.">
            <Input value={f.reasonCode} onChange={(e) => setF((p) => ({ ...p, reasonCode: e.target.value }))} maxLength={64} />
          </Field>
          {f.outcome === "modified" && (
            <>
              <Field label="Replacement post" required error={errors.modifiedPostId}>
                <PostField value={f.modifiedPostId} onChange={(id) => setF((p) => ({ ...p, modifiedPostId: id }))} />
              </Field>
              <Field label="Effective date" required error={errors.effectiveDate}>
                <DateInput value={f.effectiveDate} onChange={(iso) => setF((p) => ({ ...p, effectiveDate: iso }))} />
              </Field>
            </>
          )}
        </FormModal>
      </div>
      {!undecided && <p style={{ fontSize: 12.5, color: "var(--ink2)", margin: 0 }}>This appeal has already been decided.</p>}
      {undecided && !allowed && (
        <p role="note" style={{ fontSize: 12.5, color: "var(--ink2)", margin: 0 }}>
          This appeal must be decided by an authority above {levelLabel}. Your role can&apos;t decide it.
        </p>
      )}
      {undecided && allowed && isSelf && (
        <p role="note" style={{ fontSize: 12.5, color: "var(--ink2)", margin: 0 }}>
          You drafted this order, raised its request, or are the employee concerned, so a different officer must decide the appeal.
        </p>
      )}
      <CommandNotice cmd={cmd} />
    </div>
  );
}
