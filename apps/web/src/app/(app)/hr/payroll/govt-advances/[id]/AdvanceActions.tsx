"use client";

import { useState } from "react";
import { AcceptedNotice, Alert, Button, Card, ConfirmDialog, Field, Input, Modal, Select, Textarea } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { formatMoney } from "@/lib/formatters";
import { disburseAdvance, forecloseAdvance, rejectAdvance, sanctionAdvance } from "../_data/client";
import { useWriteError } from "../_data/usePayrollWriteError";
import type { Advance } from "../_data/types";
import { validateDisburse, validateForeclose, validateSanction, type FieldErrors, type ForecloseMode } from "../_data/validation";

type Dialog = "sanction" | "reject" | "disburse" | "foreclose" | null;

export interface AdvanceActionsProps {
  advance: Advance;
  /** Total to close today (from the foreclosure quote) when the advance is disbursed. */
  quoteTotalMinor: number | null;
  /** The signed-in login's id (JWT sub) — compared with the advance's filer/sanctioner. */
  currentUserId: string | null;
  /** The signed-in user's own employee id, when linked — compared with the beneficiary. */
  myEmployeeId: string | null;
}

export function AdvanceActions({ advance, quoteTotalMinor, currentUserId, myEmployeeId }: AdvanceActionsProps) {
  const accepted = useAcceptedWrite();
  const writeError = useWriteError("advance decision");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  // sanction form
  const [sanctionRupees, setSanctionRupees] = useState("");
  const [principalInst, setPrincipalInst] = useState("");
  const [interestInst, setInterestInst] = useState("");
  const [remarks, setRemarks] = useState("");
  // disburse form
  const [startPeriod, setStartPeriod] = useState("");
  const [disburseNote, setDisburseNote] = useState("");
  // foreclose form
  const [mode, setMode] = useState<ForecloseMode>("payroll");
  const [receiptRef, setReceiptRef] = useState("");
  const [closePeriod, setClosePeriod] = useState("");
  const [closeReason, setCloseReason] = useState("");

  const isApplicant = (currentUserId !== null && advance.appliedBy === currentUserId) || (myEmployeeId !== null && advance.employeeId === myEmployeeId);
  const isSanctioner = currentUserId !== null && advance.sanctionedBy === currentUserId;
  const sanctionBlocked = isApplicant;
  const disburseBlocked = isApplicant || isSanctioner;
  const forecloseBlocked = isApplicant;

  function open(d: Dialog) {
    writeError.clear();
    setErrors({});
    setDialog(d);
  }
  function close() {
    if (!busy) setDialog(null);
  }

  async function submit(send: () => Promise<unknown>) {
    setBusy(true);
    writeError.clear();
    try {
      await send();
      accepted.accept();
      setDialog(null);
    } catch (err) {
      await writeError.handle(err);
    } finally {
      setBusy(false);
    }
  }

  function onSanction(e: React.FormEvent) {
    e.preventDefault();
    const r = validateSanction({ sanctionedRupees: sanctionRupees, principalInstalments: principalInst, interestInstalments: interestInst, remarks }, advance);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    void submit(() => sanctionAdvance(advance.id, r.body));
  }
  function onDisburse(e: React.FormEvent) {
    e.preventDefault();
    const r = validateDisburse({ recoveryStartPeriod: startPeriod, reason: disburseNote });
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    void submit(() => disburseAdvance(advance.id, r.body));
  }
  function onForeclose(e: React.FormEvent) {
    e.preventDefault();
    const r = validateForeclose({ mode, receiptRef, period: closePeriod, reason: closeReason });
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    void submit(() => forecloseAdvance(advance.id, r.body));
  }

  const { status } = advance;
  const terminal = status === "rejected" || status === "closed";

  return (
    <Card title="Actions" padding>
      <div style={{ display: "grid", gap: 12 }}>
        {terminal && <p style={{ margin: 0 }}>This advance is {status}. No further action is possible.</p>}
        {status === "applied" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant="primary" disabled={sanctionBlocked} onClick={() => open("sanction")}>Sanction…</Button>
            <Button variant="danger" onClick={() => open("reject")}>Reject…</Button>
          </div>
        )}
        {status === "sanctioned" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant="primary" disabled={disburseBlocked} onClick={() => open("disburse")}>Disburse…</Button>
          </div>
        )}
        {status === "disbursed" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant="secondary" disabled={forecloseBlocked} onClick={() => open("foreclose")}>Foreclose…</Button>
          </div>
        )}
        {status === "applied" && sanctionBlocked && (
          <p role="note" style={{ margin: 0, fontSize: 13 }}>You filed this advance or it is for you, so another officer needs to sanction it.</p>
        )}
        {status === "sanctioned" && disburseBlocked && (
          <p role="note" style={{ margin: 0, fontSize: 13 }}>You filed or sanctioned this advance, or it is for you, so another officer needs to disburse it.</p>
        )}
        {status === "disbursed" && forecloseBlocked && (
          <p role="note" style={{ margin: 0, fontSize: 13 }}>This advance is for you, so another officer needs to foreclose it.</p>
        )}
        {writeError.message && dialog === null && <Alert variant="danger">{writeError.message}</Alert>}
        <AcceptedNotice {...accepted.noticeProps} message="Your decision has been received. Refresh to see the advance update." />
      </div>

      <Modal open={dialog === "sanction"} onClose={close} title="Sanction advance" size="md">
        <form onSubmit={onSanction} noValidate style={{ display: "grid", gap: 14 }}>
          <p style={{ margin: 0 }}>Requested: <strong>{formatMoney(advance.requestedMinor)}</strong> over {advance.principalInstalments} instalments.</p>
          <Field label="Amount to sanction (₹)" hint="Leave blank to sanction the full amount requested." error={errors.sanctionedMinor ?? writeError.fieldError("sanctionedMinor")}>
            <Input inputMode="decimal" value={sanctionRupees} onChange={(e) => setSanctionRupees(e.target.value)} />
          </Field>
          <Field label="Principal instalments" hint="Leave blank to keep the number requested." error={errors.principalInstalments ?? writeError.fieldError("principalInstalments")}>
            <Input inputMode="numeric" value={principalInst} onChange={(e) => setPrincipalInst(e.target.value)} />
          </Field>
          {advance.interestRateBps > 0 && (
            <Field label="Interest instalments" required={advance.interestInstalments === null} error={errors.interestInstalments ?? writeError.fieldError("interestInstalments")}>
              <Input inputMode="numeric" value={interestInst} onChange={(e) => setInterestInst(e.target.value)} />
            </Field>
          )}
          <Field label="Remarks" required error={errors.remarks ?? writeError.fieldError("remarks")}>
            <Textarea rows={3} maxLength={500} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
          {writeError.message && <Alert variant="danger">{writeError.message}</Alert>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>Sanction advance</Button>
          </div>
        </form>
      </Modal>

      <Modal open={dialog === "disburse"} onClose={close} title="Disburse advance" size="md">
        <form onSubmit={onDisburse} noValidate style={{ display: "grid", gap: 14 }}>
          <p style={{ margin: 0 }}>Sanctioned: <strong>{formatMoney(advance.sanctionedMinor)}</strong>. Recovery from salary starts in the month below.</p>
          <Field label="Recovery starts in" hint="Leave blank to start next payroll month." error={errors.recoveryStartPeriod ?? writeError.fieldError("recoveryStartPeriod")}>
            <Input type="month" value={startPeriod} onChange={(e) => setStartPeriod(e.target.value)} />
          </Field>
          <Field label="Note" error={errors.reason ?? writeError.fieldError("reason")}>
            <Textarea rows={2} maxLength={500} value={disburseNote} onChange={(e) => setDisburseNote(e.target.value)} />
          </Field>
          {writeError.message && <Alert variant="danger">{writeError.message}</Alert>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>Disburse advance</Button>
          </div>
        </form>
      </Modal>

      <Modal open={dialog === "foreclose"} onClose={close} title="Foreclose advance" size="md">
        <form onSubmit={onForeclose} noValidate style={{ display: "grid", gap: 14 }}>
          {quoteTotalMinor !== null && <p style={{ margin: 0 }}>Total to close today: <strong>{formatMoney(quoteTotalMinor)}</strong></p>}
          <Field label="How is it being cleared?" required>
            <Select value={mode} onChange={(e) => setMode(e.target.value as ForecloseMode)}>
              <option value="payroll">Recover the balance from the next salary</option>
              <option value="lump_sum">Employee pays a lump sum</option>
            </Select>
          </Field>
          {mode === "lump_sum" && (
            <Field label="Receipt number" required error={errors.receiptRef ?? writeError.fieldError("receiptRef")}>
              <Input value={receiptRef} maxLength={128} onChange={(e) => setReceiptRef(e.target.value)} />
            </Field>
          )}
          <Field label="Month of closure" hint="Leave blank for the current payroll month." error={errors.period ?? writeError.fieldError("period")}>
            <Input type="month" value={closePeriod} onChange={(e) => setClosePeriod(e.target.value)} />
          </Field>
          <Field label="Reason" required error={errors.reason ?? writeError.fieldError("reason")}>
            <Textarea rows={3} maxLength={500} value={closeReason} onChange={(e) => setCloseReason(e.target.value)} />
          </Field>
          {writeError.message && <Alert variant="danger">{writeError.message}</Alert>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>Foreclose advance</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={dialog === "reject"}
        title="Reject advance"
        description="The employee will see the advance as rejected with your reason."
        confirmLabel="Reject advance"
        danger
        requireReason
        reasonLabel="Reason for rejection"
        minReasonLength={3}
        maxReasonLength={500}
        busy={busy}
        errorMessage={writeError.message || undefined}
        onConfirm={(reason) => void submit(() => rejectAdvance(advance.id, reason ?? ""))}
        onCancel={close}
      />
    </Card>
  );
}
