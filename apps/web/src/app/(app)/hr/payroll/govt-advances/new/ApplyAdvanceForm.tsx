"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AcceptedNotice, Alert, Button, Card, Field, Input, Select, Textarea } from "@/app/_components/ds";
import { EmployeePicker } from "@/app/_components/EmployeePicker";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { formatMoney } from "@/lib/formatters";
import { applyAdvance } from "../_data/client";
import { bpsToPercentText } from "../_data/labels";
import type { AdvanceType } from "../_data/types";
import { useWriteError } from "../_data/usePayrollWriteError";
import { applyAdvanceSchema, rupeesToPaise, wholeNumber, zodErrors, type FieldErrors } from "../_data/validation";

export function ApplyAdvanceForm({ types, selfEmployee }: { types: AdvanceType[]; selfEmployee: { id: string; label: string } | null }) {
  const accepted = useAcceptedWrite();
  const writeError = useWriteError("government advance");
  const [employeeId, setEmployeeId] = useState<string | null>(selfEmployee?.id ?? null);
  const [typeCode, setTypeCode] = useState(types[0]?.code ?? "");
  const [amount, setAmount] = useState("");
  const [instalments, setInstalments] = useState("");
  const [purpose, setPurpose] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const type = useMemo(() => types.find((t) => t.code === typeCode), [types, typeCode]);

  function clearField(name: string) {
    setErrors((e) => {
      if (!(name in e)) return e;
      const next = { ...e };
      delete next[name];
      return next;
    });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    writeError.clear();
    const parsed = applyAdvanceSchema(type).safeParse({
      employeeId: employeeId ?? "",
      typeCode,
      requestedMinor: rupeesToPaise(amount) ?? Number.NaN,
      principalInstalments: wholeNumber(instalments) ?? Number.NaN,
      purpose,
    });
    if (!parsed.success) {
      const errs = zodErrors(parsed.error);
      if (errs.requestedMinor && Number.isNaN(rupeesToPaise(amount) ?? Number.NaN) && !amount.trim()) errs.requestedMinor = "Enter the amount in rupees, for example 25000 or 25000.50.";
      setErrors(errs);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const v = parsed.data;
      await applyAdvance({
        employeeId: v.employeeId,
        typeCode: v.typeCode,
        requestedMinor: v.requestedMinor,
        principalInstalments: v.principalInstalments,
        ...(v.purpose ? { purpose: v.purpose } : {}),
      });
      accepted.accept();
      setAmount("");
      setInstalments("");
      setPurpose("");
    } catch (err) {
      await writeError.handle(err);
    } finally {
      setBusy(false);
    }
  }

  if (types.length === 0) {
    return (
      <Card padding>
        <Alert variant="warning" title="No advance types are available">
          An administrator needs to switch on at least one advance type before anyone can apply.
        </Alert>
      </Card>
    );
  }

  return (
    <Card padding>
      <form onSubmit={onSubmit} noValidate style={{ display: "grid", gap: 16, maxWidth: 640 }} aria-label="New government advance">
        {selfEmployee ? (
          <p style={{ margin: 0 }}>Applying for <strong>{selfEmployee.label}</strong></p>
        ) : (
          <Field label="Employee" required error={errors.employeeId ?? writeError.fieldError("employeeId")}>
            <EmployeePicker
              value={employeeId}
              onChange={(id) => { setEmployeeId(id); clearField("employeeId"); }}
              directory="payroll"
              clearable
            />
          </Field>
        )}
        <Field label="Advance type" required error={errors.typeCode ?? writeError.fieldError("typeCode")}>
          <Select value={typeCode} onChange={(e) => { setTypeCode(e.target.value); clearField("typeCode"); }}>
            {types.map((t) => (<option key={t.code} value={t.code}>{t.name}</option>))}
          </Select>
        </Field>
        {type && (
          <Alert variant="info" role="note" title={type.name}>
            {type.interestBearing ? `Interest ${bpsToPercentText(type.interestRateBps)} a year. ` : "Interest-free. "}
            {type.maxPrincipalMinor ? `Up to ${formatMoney(type.maxPrincipalMinor)}. ` : ""}
            {type.maxBasicMultiple ? `Up to ${type.maxBasicMultiple} months of basic pay. ` : ""}
            Up to {type.maxPrincipalInstalments} monthly instalments.
            {type.oneActivePerType ? " Only one running advance of this type is allowed." : ""}
            {type.provisional ? " These limits are the platform defaults until your office confirms its own." : ""}
          </Alert>
        )}
        <Field label="Amount requested (₹)" required hint="For example 25000 or 25000.50" error={errors.requestedMinor ?? writeError.fieldError("requestedMinor")}>
          <Input inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); clearField("requestedMinor"); }} />
        </Field>
        <Field label="Number of monthly instalments" required error={errors.principalInstalments ?? writeError.fieldError("principalInstalments")}>
          <Input inputMode="numeric" value={instalments} onChange={(e) => { setInstalments(e.target.value); clearField("principalInstalments"); }} />
        </Field>
        <Field label="Purpose" error={errors.purpose ?? writeError.fieldError("purpose")}>
          <Textarea rows={3} maxLength={500} value={purpose} onChange={(e) => { setPurpose(e.target.value); clearField("purpose"); }} />
        </Field>
        {writeError.message && <Alert variant="danger">{writeError.message}</Alert>}
        <AcceptedNotice {...accepted.noticeProps} message="Your advance request has been received. It appears in the list once it is recorded." />
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <Button type="submit" variant="primary" loading={busy}>{busy ? "Submitting…" : "Submit request"}</Button>
          <Link href="/hr/payroll/govt-advances" className="btn ghost">Back to advances</Link>
        </div>
      </form>
    </Card>
  );
}
