"use client";

import { useState } from "react";
import { AcceptedNotice, Alert, Button, Card, ConfirmDialog, Field, Input, Modal, Textarea } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { formatMoney } from "@/lib/formatters";
import { useWriteError } from "../../govt-advances/_data/usePayrollWriteError";
import type { FieldErrors } from "../../govt-advances/_data/validation";
import { recordClaimPayment, rejectClaim, sanctionClaim, verifyClaim } from "../_data/client";
import type { Claim } from "../_data/types";
import { validateClaimSanction, validatePaymentPeriod } from "../_data/validation";

type Dialog = "verify" | "sanction" | "reject" | "payment" | null;

export interface ClaimActionsProps {
  claim: Claim;
  currentUserId: string | null;
  myEmployeeId: string | null;
}

export function ClaimActions({ claim, currentUserId, myEmployeeId }: ClaimActionsProps) {
  const accepted = useAcceptedWrite();
  const writeError = useWriteError("claim decision");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [approved, setApproved] = useState("");
  const [remarks, setRemarks] = useState("");
  const [period, setPeriod] = useState("");

  const isClaimant = (myEmployeeId !== null && claim.employeeId === myEmployeeId) || (currentUserId !== null && claim.submittedBy === currentUserId);
  const verifyBlocked = isClaimant;
  const sanctionBlocked = isClaimant;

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
    const r = validateClaimSanction({ approvedRupees: approved, remarks }, claim.entitlementMinor);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    void submit(() => sanctionClaim(claim.id, r.body));
  }
  function onPayment(e: React.FormEvent) {
    e.preventDefault();
    const bad = validatePaymentPeriod(period);
    if (bad) return setErrors({ period: bad });
    setErrors({});
    void submit(() => recordClaimPayment(claim.id, period.trim() || undefined));
  }

  const { status } = claim;
  return (
    <Card title="Actions" padding>
      <div style={{ display: "grid", gap: 12 }}>
        {status === "rejected" && <p style={{ margin: 0 }}>This claim was rejected. No further action is possible.</p>}
        {status === "payment_recorded" && <p style={{ margin: 0 }}>Payment has been recorded for this claim.</p>}
        {status === "submitted" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant="primary" disabled={verifyBlocked} onClick={() => open("verify")}>Verify…</Button>
            <Button variant="danger" onClick={() => open("reject")}>Reject…</Button>
          </div>
        )}
        {status === "verified" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant="primary" disabled={sanctionBlocked} onClick={() => open("sanction")}>Sanction…</Button>
            <Button variant="danger" onClick={() => open("reject")}>Reject…</Button>
          </div>
        )}
        {status === "sanctioned" && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button variant="primary" onClick={() => open("payment")}>Record payment…</Button>
          </div>
        )}
        {status === "submitted" && verifyBlocked && (
          <p role="note" style={{ margin: 0, fontSize: 13 }}>You submitted this claim or it is for you, so another officer needs to verify it.</p>
        )}
        {status === "verified" && sanctionBlocked && (
          <p role="note" style={{ margin: 0, fontSize: 13 }}>This claim is for you, so another officer needs to sanction it.</p>
        )}
        {writeError.message && dialog === null && <Alert variant="danger">{writeError.message}</Alert>}
        <AcceptedNotice {...accepted.noticeProps} message="Your decision has been received. Refresh to see the claim update." />
      </div>

      <ConfirmDialog
        open={dialog === "verify"}
        title="Verify claim"
        description="Confirm the bills and details match what was claimed. A different officer then sanctions it."
        confirmLabel="Verify claim"
        optionalReason
        reasonLabel="Note (optional)"
        maxReasonLength={500}
        busy={busy}
        errorMessage={writeError.message || undefined}
        onConfirm={(note) => void submit(() => verifyClaim(claim.id, note))}
        onCancel={close}
      />

      <Modal open={dialog === "sanction"} onClose={close} title="Sanction claim" size="md">
        <form onSubmit={onSanction} noValidate style={{ display: "grid", gap: 14 }}>
          <p style={{ margin: 0 }}>Claimed {formatMoney(claim.claimedMinor)} · Entitled <strong>{formatMoney(claim.entitlementMinor)}</strong></p>
          <Field label="Amount to approve (₹)" hint="Leave blank to approve the full entitlement." error={errors.approvedMinor ?? writeError.fieldError("approvedMinor")}>
            <Input inputMode="decimal" value={approved} onChange={(e) => setApproved(e.target.value)} />
          </Field>
          <Field label="Remarks" required error={errors.remarks ?? writeError.fieldError("remarks")}>
            <Textarea rows={3} maxLength={500} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
          {writeError.message && <Alert variant="danger">{writeError.message}</Alert>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>Sanction claim</Button>
          </div>
        </form>
      </Modal>

      <Modal open={dialog === "payment"} onClose={close} title="Record payment" size="md">
        <form onSubmit={onPayment} noValidate style={{ display: "grid", gap: 14 }}>
          <p style={{ margin: 0 }}>Approved: <strong>{formatMoney(claim.approvedMinor)}</strong>. The amount is paid through payroll.</p>
          <Field label="Pay in" hint="Leave blank for the current payroll month." error={errors.period ?? writeError.fieldError("period")}>
            <Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
          </Field>
          {writeError.message && <Alert variant="danger">{writeError.message}</Alert>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>Record payment</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={dialog === "reject"}
        title="Reject claim"
        description="The employee will see the claim as rejected with your reason."
        confirmLabel="Reject claim"
        danger
        requireReason
        reasonLabel="Reason for rejection"
        minReasonLength={3}
        maxReasonLength={500}
        busy={busy}
        errorMessage={writeError.message || undefined}
        onConfirm={(reason) => void submit(() => rejectClaim(claim.id, reason ?? ""))}
        onCancel={close}
      />
    </Card>
  );
}
