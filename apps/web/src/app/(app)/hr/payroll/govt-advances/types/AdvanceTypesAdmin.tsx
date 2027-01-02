"use client";

import { useState } from "react";
import { AcceptedNotice, Alert, Button, Card, DataTable, Field, Input, Modal, StatusPill, Textarea } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { formatMoney } from "@/lib/formatters";
import { minorToRupeesInput } from "@/lib/money";
import { setAdvanceType } from "../_data/client";
import { bpsToPercentInput, bpsToPercentText } from "../_data/labels";
import { useWriteError } from "../_data/usePayrollWriteError";
import type { AdvanceType } from "../_data/types";
import { validateAdvanceType, type FieldErrors } from "../_data/validation";

type Row = AdvanceType & { interestText: string; limitText: string };

export function AdvanceTypesAdmin({ types }: { types: AdvanceType[] }) {
  const accepted = useAcceptedWrite();
  const writeError = useWriteError("advance type");
  const [editing, setEditing] = useState<AdvanceType | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [name, setName] = useState("");
  const [interest, setInterest] = useState("");
  const [maxRupees, setMaxRupees] = useState("");
  const [basicMultiple, setBasicMultiple] = useState("");
  const [principalInst, setPrincipalInst] = useState("");
  const [interestInst, setInterestInst] = useState("");
  const [onePer, setOnePer] = useState(false);
  const [active, setActive] = useState(true);
  const [reason, setReason] = useState("");

  function edit(t: AdvanceType) {
    writeError.clear();
    setErrors({});
    setEditing(t);
    setName(t.name);
    setInterest(bpsToPercentInput(t.interestRateBps));
    setMaxRupees(t.maxPrincipalMinor === null ? "" : minorToRupeesInput(t.maxPrincipalMinor));
    setBasicMultiple(t.maxBasicMultiple === null ? "" : String(t.maxBasicMultiple));
    setPrincipalInst(String(t.maxPrincipalInstalments));
    setInterestInst(String(t.maxInterestInstalments));
    setOnePer(t.oneActivePerType);
    setActive(t.active);
    setReason("");
  }

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const r = validateAdvanceType({
      name,
      interestPercent: interest,
      maxPrincipalRupees: maxRupees,
      maxBasicMultiple: basicMultiple,
      maxPrincipalInstalments: principalInst,
      maxInterestInstalments: interestInst,
      oneActivePerType: onePer,
      active,
      changeReason: reason,
    });
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    setBusy(true);
    writeError.clear();
    try {
      await setAdvanceType(editing.code, r.body);
      accepted.accept();
      setEditing(null);
    } catch (err) {
      await writeError.handle(err);
    } finally {
      setBusy(false);
    }
  }

  const rows: Row[] = types.map((t) => ({
    ...t,
    interestText: t.interestBearing ? `${bpsToPercentText(t.interestRateBps)} a year` : "Interest-free",
    limitText: [t.maxPrincipalMinor ? formatMoney(t.maxPrincipalMinor) : null, t.maxBasicMultiple ? `${t.maxBasicMultiple} × basic` : null].filter(Boolean).join(" or ") || "No fixed limit",
  }));

  return (
    <>
      <AcceptedNotice {...accepted.noticeProps} message="Your change has been received. Refresh to see the updated rule." />
      <Card padding>
        <DataTable<Row>
          caption="Advance types"
          columns={[
            { key: "name", label: "Type" },
            { key: "interestText", label: "Interest" },
            { key: "limitText", label: "Limit" },
            { key: "maxPrincipalInstalments", label: "Max instalments", align: "right" },
            { key: "active", label: "Status", render: (r) => <StatusPill status={r.active ? "active" : "inactive"} label={r.active ? "Active" : "Switched off"} variant={r.active ? "good" : "mut"} /> },
            { key: "provisional", label: "Rule source", render: (r) => (r.provisional ? "Platform default" : "Set by your office") },
            { key: "code", label: "Edit", render: (r) => <Button size="sm" variant="secondary" onClick={() => edit(r)} aria-label={`Edit ${r.name}`}>Edit</Button> },
          ]}
          rows={rows}
          emptyTitle="No advance types"
          emptyMessage="No advance types are configured for this office."
        />
      </Card>

      <Modal open={editing !== null} onClose={() => { if (!busy) setEditing(null); }} title={editing ? `Edit ${editing.name}` : "Edit advance type"} size="lg">
        <form onSubmit={onSave} noValidate style={{ display: "grid", gap: 14 }}>
          <Field label="Name" required error={errors.name ?? writeError.fieldError("name")}>
            <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Interest per year (%)" required hint="Enter 0 for an interest-free advance." error={errors.interestRateBps ?? writeError.fieldError("interestRateBps")}>
            <Input inputMode="decimal" value={interest} onChange={(e) => setInterest(e.target.value)} />
          </Field>
          <Field label="Maximum amount (₹)" hint="Leave blank for no fixed limit." error={errors.maxPrincipalMinor ?? writeError.fieldError("maxPrincipalMinor")}>
            <Input inputMode="decimal" value={maxRupees} onChange={(e) => setMaxRupees(e.target.value)} />
          </Field>
          <Field label="Maximum, in months of basic pay" hint="Leave blank if the limit is not tied to basic pay." error={errors.maxBasicMultiple ?? writeError.fieldError("maxBasicMultiple")}>
            <Input inputMode="numeric" value={basicMultiple} onChange={(e) => setBasicMultiple(e.target.value)} />
          </Field>
          <Field label="Maximum principal instalments" required error={errors.maxPrincipalInstalments ?? writeError.fieldError("maxPrincipalInstalments")}>
            <Input inputMode="numeric" value={principalInst} onChange={(e) => setPrincipalInst(e.target.value)} />
          </Field>
          <Field label="Maximum interest instalments" required error={errors.maxInterestInstalments ?? writeError.fieldError("maxInterestInstalments")}>
            <Input inputMode="numeric" value={interestInst} onChange={(e) => setInterestInst(e.target.value)} />
          </Field>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" checked={onePer} onChange={(e) => setOnePer(e.target.checked)} />
            Only one running advance of this type per employee
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Employees can apply for this type
          </label>
          <Field label="Reason for the change" required hint="Kept in the audit trail." error={errors.changeReason ?? writeError.fieldError("changeReason")}>
            <Textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {writeError.message && <Alert variant="danger">{writeError.message}</Alert>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>Save advance type</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
