"use client";

/**
 * ProposeVersionForm -- propose a NEW effective-dated version of a leave type's policy
 * (POST /v1/hrms/admin/leave-policy-versions). The write is a queued command (202): it lands as "pending" and a
 * different administrator approves or rejects it. Validation mirrors the service (versionSchema.ts).
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { AcceptedNotice, Button, Card, DateInput, Field, Input, Select, Textarea } from "@/app/_components/ds";
import { todayIST } from "@/lib/formatters";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import type { AcceptedReceipt } from "../../pension/_data/http";
import { proposeVersion } from "./_data/client";
import type { AccrualFrequency, EncashmentRule } from "./_data/types";
import { ENCASH_LABEL, FREQ_LABEL } from "./policyLabels";
import { EMPTY_PROPOSE, validatePropose, type ProposeFormValues } from "./versionSchema";

const YES_NO = [
  { v: "no", l: "No" },
  { v: "yes", l: "Yes" },
];

export function ProposeVersionForm({
  codes,
  latestByCode,
  initialCode = "",
}: {
  codes: string[];
  /** Latest non-rejected effective date per leave type (a new version must come strictly after it). */
  latestByCode: Record<string, string>;
  initialCode?: string;
}) {
  const accepted = useAcceptedWrite<AcceptedReceipt>();
  const [values, setValues] = useState<ProposeFormValues>({ ...EMPTY_PROPOSE, leaveTypeCode: codes.includes(initialCode) ? initialCode : "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof ProposeFormValues>(k: K, v: ProposeFormValues[K]) => setValues((p) => ({ ...p, [k]: v }));
  const latest = values.leaveTypeCode ? (latestByCode[values.leaveTypeCode] ?? null) : null;
  const today = useMemo(() => todayIST(), []);
  const done = accepted.phase === "accepted" || accepted.phase === "confirmed";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const res = validatePropose(values, { latestEffectiveFrom: latest, today });
    if (!res.ok) {
      setErrors(res.errors);
      return;
    }
    setErrors({});
    await accepted.run(() => proposeVersion(res.data));
  }

  const num = (k: keyof ProposeFormValues, label: string, hint?: string) => (
    <Field label={label} {...(errors[k] ? { error: errors[k] } : {})} {...(hint ? { hint } : {})}>
      <Input inputMode="decimal" value={String(values[k])} onChange={(e) => set(k, e.target.value as never)} />
    </Field>
  );
  const yn = (k: "carryForward" | "sandwichRule" | "prefixSuffixRule", label: string) => (
    <Field label={label}>
      <Select value={values[k] ? "yes" : "no"} onChange={(e) => set(k, e.target.value === "yes")}>
        {YES_NO.map((o) => (
          <option key={o.v} value={o.v}>{o.l}</option>
        ))}
      </Select>
    </Field>
  );

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <AcceptedNotice {...accepted.noticeProps} message="Version proposed. It is pending until a different administrator approves it." />
      {done && (
        <p style={{ fontSize: 13 }}>
          <Link href="/hr/leave-policies/versions">Back to policy versions</Link>
        </p>
      )}
      <Card title="Which version" padding>
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
          <Field label="Leave type" required {...(errors.leaveTypeCode ? { error: errors.leaveTypeCode } : {})}>
            <Select value={values.leaveTypeCode} onChange={(e) => set("leaveTypeCode", e.target.value)}>
              <option value="">Select a leave type</option>
              {codes.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field
            label="Takes effect on"
            required
            {...(errors.effectiveFrom ? { error: errors.effectiveFrom } : {})}
            hint={latest ? `Must be after ${latest} (the latest existing version) and not in the past.` : "Must not be in the past."}
          >
            <DateInput value={values.effectiveFrom} onChange={(d) => set("effectiveFrom", d)} min={today} />
          </Field>
        </div>
      </Card>

      <Card title="Accrual" padding>
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          <Field label="Accrual frequency" required>
            <Select value={values.accrualFrequency} onChange={(e) => set("accrualFrequency", e.target.value as AccrualFrequency)}>
              {(Object.keys(FREQ_LABEL) as AccrualFrequency[]).map((f) => (
                <option key={f} value={f}>{FREQ_LABEL[f]}</option>
              ))}
            </Select>
          </Field>
          {num("accrualPerPeriod", "Days per period", "0 to 366")}
          {num("accrualPerCompletedMonth", "Pro-rata days per completed month", "0 to 31")}
          {num("maxDaysPerYear", "Maximum days per year", "Whole number, 0 to 730")}
          {num("maxAccumulation", "Maximum accumulation", "Whole number, 0 to 20000")}
          {yn("carryForward", "Carry forward")}
          {num("carryForwardCap", "Carry-forward cap (days)", "Leave blank for no cap. Needs carry forward to be Yes.")}
        </div>
      </Card>

      <Card title="Encashment and usage" padding>
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          <Field label="Encashment" required>
            <Select value={values.encashmentRule} onChange={(e) => set("encashmentRule", e.target.value as EncashmentRule)}>
              {(Object.keys(ENCASH_LABEL) as EncashmentRule[]).map((r) => (
                <option key={r} value={r}>{ENCASH_LABEL[r]}</option>
              ))}
            </Select>
          </Field>
          {num("encashmentMaxDays", "Maximum encashable days", "Must be 0 when encashment is not allowed")}
          {num("minServiceMonths", "Minimum service (months)")}
          <Field label="Count days as" required>
            <Select value={values.countMethod} onChange={(e) => set("countMethod", e.target.value as "calendar" | "working_days")}>
              <option value="calendar">Calendar days</option>
              <option value="working_days">Working days</option>
            </Select>
          </Field>
          {num("maxContinuousDays", "Maximum continuous days", "1 to 730")}
          {yn("sandwichRule", "Sandwich rule")}
          {yn("prefixSuffixRule", "Prefix / suffix rule")}
          {num("halfPayConversionRatio", "Half-pay conversion ratio", "Leave blank where not relevant. 0 to 10.")}
        </div>
      </Card>

      <Card title="Why" padding>
        <Field label="Reason for the change" required {...(errors.reason ? { error: errors.reason } : {})} hint="10 to 500 characters. It is shown to the approver.">
          <Textarea rows={3} maxLength={500} value={values.reason} onChange={(e) => set("reason", e.target.value)} />
        </Field>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <Button type="submit" loading={accepted.isBusy} disabled={done}>Propose version</Button>
          <Link className="btn ghost" href="/hr/leave-policies/versions">Cancel</Link>
        </div>
      </Card>
    </form>
  );
}
