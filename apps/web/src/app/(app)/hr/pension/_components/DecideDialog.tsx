"use client";

/**
 * DecideDialog -- the one approve / reject dialog for every maker-checker decision in the HRMS leave/DPC/pension
 * lane. Built on ds/Modal. The caller supplies `onSubmit`, which performs the POST and throws a plain-language
 * Error on failure; that message is shown inside the dialog (role=alert) and nothing is closed on error.
 */
import { useId, useState } from "react";
import { Alert, Button, Field, Modal, Select, Textarea } from "@/app/_components/ds";

export type Decision = "approve" | "reject";

export interface DecideDialogProps {
  open: boolean;
  title: string;
  /** Who/what is being decided, shown above the form. */
  subject: string;
  /** Minimum note length required when rejecting (pension: 10). 0 = note optional. */
  rejectNoteMin?: number;
  /** Label for the approve option, e.g. "Approve and issue PPO". */
  approveLabel?: string;
  onClose: () => void;
  onSubmit: (decision: Decision, note: string | null) => Promise<void>;
}

export function DecideDialog({ open, title, subject, rejectNoteMin = 0, approveLabel = "Approve", onClose, onSubmit }: DecideDialogProps) {
  const [decision, setDecision] = useState<Decision>("approve");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | undefined>(undefined);
  const descId = useId();

  function close() {
    if (busy) return;
    setError(null);
    setNoteError(undefined);
    onClose();
  }

  async function submit() {
    const trimmed = note.trim();
    if (trimmed.length > 500) {
      setNoteError("Keep the note within 500 characters.");
      return;
    }
    if (decision === "reject" && rejectNoteMin > 0 && trimmed.length < rejectNoteMin) {
      setNoteError(`Give a reason of at least ${rejectNoteMin} characters when rejecting.`);
      return;
    }
    setNoteError(undefined);
    setError(null);
    setBusy(true);
    try {
      await onSubmit(decision, trimmed === "" ? null : trimmed);
      setNote("");
      setDecision("approve");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "We could not record that decision. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title={title} size="md" describedById={descId}>
      <p id={descId} style={{ margin: "0 0 12px", fontSize: 13, color: "var(--ink2)" }}>{subject}</p>
      {error && <Alert variant="danger">{error}</Alert>}
      <div style={{ display: "grid", gap: 12 }}>
        <Field label="Decision" required>
          <Select value={decision} onChange={(e) => setDecision(e.target.value as Decision)}>
            <option value="approve">{approveLabel}</option>
            <option value="reject">Reject / return</option>
          </Select>
        </Field>
        <Field
          label={decision === "reject" && rejectNoteMin > 0 ? "Reason" : "Note (optional)"}
          required={decision === "reject" && rejectNoteMin > 0}
          {...(noteError ? { error: noteError } : {})}
        >
          <Textarea rows={3} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <Button variant="ghost" type="button" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="button" variant={decision === "reject" ? "danger" : "primary"} loading={busy} onClick={() => void submit()}>
            {decision === "reject" ? "Reject" : approveLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
