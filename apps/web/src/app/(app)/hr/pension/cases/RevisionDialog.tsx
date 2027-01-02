"use client";

/** RevisionDialog -- propose a pay-commission revision of a sanctioned pension (POST /v1/hrms/pension-cases/:id/revisions). Fitment factor is typed as 2.57 and sent as basis points (25700). */
import { useState } from "react";
import { Alert, Button, DateInput, Field, Input, Modal, Textarea } from "@/app/_components/ds";
import { proposePensionRevision } from "../_data/client";
import { factorToBps, validateRevision, type RevisionFormValues } from "../_data/pensionSchema";

const EMPTY: RevisionFormValues = { eventCode: "", effectiveFrom: "", factor: "", reason: "" };

export function RevisionDialog({
  open, caseId, retirementDate, onClose, onAccepted,
}: {
  open: boolean;
  caseId: string;
  retirementDate: string;
  onClose: () => void;
  onAccepted: () => void;
}) {
  const [v, setV] = useState<RevisionFormValues>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const err = (k: string) => (errors[k] ? { error: errors[k] } : {});
  const bps = factorToBps(v.factor);

  function close() {
    if (busy) return;
    setError(null);
    setErrors({});
    onClose();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = validateRevision(v, retirementDate);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    setError(null);
    setBusy(true);
    try {
      await proposePensionRevision(caseId, r.data);
      setV(EMPTY);
      onAccepted();
      onClose();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "We could not propose the revision. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title="Propose a pension revision" size="md">
      <form onSubmit={(e) => void submit(e)} noValidate style={{ display: "grid", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--ink2)" }}>
          Revises the monthly pension by a fitment factor from a pay-commission event. A different officer approves it.
        </p>
        {error && <Alert variant="danger">{error}</Alert>}
        <Field label="Pay-commission event code" required {...err("eventCode")} hint="For example 8TH_CPC.">
          <Input value={v.eventCode} onChange={(e) => setV((p) => ({ ...p, eventCode: e.target.value }))} />
        </Field>
        <Field label="Takes effect on" required {...err("effectiveFrom")} hint="Not before the retirement date.">
          <DateInput value={v.effectiveFrom} onChange={(d) => setV((p) => ({ ...p, effectiveFrom: d }))} min={retirementDate || undefined} />
        </Field>
        <Field label="Fitment factor" required {...err("factor")} hint={bps ? `Sent as ${bps} basis points.` : "Between 1.00 and 5.00, for example 2.57."}>
          <Input inputMode="decimal" value={v.factor} onChange={(e) => setV((p) => ({ ...p, factor: e.target.value }))} />
        </Field>
        <Field label="Reason" required {...err("reason")} hint="10 to 500 characters.">
          <Textarea rows={3} maxLength={500} value={v.reason} onChange={(e) => setV((p) => ({ ...p, reason: e.target.value }))} />
        </Field>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <Button type="button" variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="submit" loading={busy}>Propose revision</Button>
        </div>
      </form>
    </Modal>
  );
}
