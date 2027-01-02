"use client";

/**
 * PolicyResolver -- "which policy is in force on date X": GET /v1/hrms/leave/policy/resolve. Shows the approved
 * version with the latest effective date on or before the chosen day (or the built-in default).
 */
import { useState } from "react";
import { Alert, Button, Card, DateInput, DetailList, Field, Select, StatusPill } from "@/app/_components/ds";
import { formatIndianDate, todayIST } from "@/lib/formatters";
import { resolvePolicy } from "./_data/client";
import type { PolicyVersion, ResolvedPolicy } from "./_data/types";
import { ENCASH_LABEL, FREQ_LABEL, sourceLabel, yesNo } from "./policyLabels";

export function policyDetailItems(v: PolicyVersion) {
  return [
    { label: "Effective from", value: formatIndianDate(v.effectiveFrom) },
    { label: "Status", value: <StatusPill status={v.status} /> },
    { label: "Source", value: sourceLabel(v) },
    { label: "Accrual", value: `${FREQ_LABEL[v.accrualFrequency]}${v.accrualFrequency === "none" ? "" : `, ${v.accrualPerPeriod} day(s) per period`}` },
    { label: "Per completed month (pro-rata)", value: String(v.accrualPerCompletedMonth) },
    { label: "Maximum days per year", value: String(v.maxDaysPerYear) },
    { label: "Maximum accumulation", value: String(v.maxAccumulation) },
    { label: "Carry forward", value: v.carryForward ? `Yes${v.carryForwardCap != null ? `, up to ${v.carryForwardCap} days` : ""}` : "No" },
    { label: "Encashment", value: `${ENCASH_LABEL[v.encashmentRule]}${v.encashmentMaxDays > 0 ? `, up to ${v.encashmentMaxDays} days` : ""}` },
    { label: "Minimum service (months)", value: String(v.minServiceMonths) },
    { label: "Day counting", value: v.countMethod === "working_days" ? "Working days" : "Calendar days" },
    { label: "Maximum continuous days", value: String(v.maxContinuousDays) },
    { label: "Sandwich rule", value: yesNo(v.sandwichRule) },
    { label: "Prefix / suffix rule", value: yesNo(v.prefixSuffixRule) },
    v.halfPayConversionRatio != null ? { label: "Half-pay conversion ratio", value: String(v.halfPayConversionRatio) } : null,
    v.reason ? { label: "Reason", value: v.reason, wide: true } : null,
  ];
}

export function PolicyResolver({ codes, initialCode }: { codes: string[]; initialCode?: string }) {
  const [code, setCode] = useState(initialCode && codes.includes(initialCode) ? initialCode : (codes[0] ?? ""));
  const [asOf, setAsOf] = useState(todayIST());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResolvedPolicy | null>(null);

  async function run() {
    if (!code || !asOf) {
      setError("Pick a leave type and a date.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setResult(await resolvePolicy(code, asOf));
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : "We could not look that up. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Policy in force on a date" padding>
      <p style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 0 }}>
        A leave application, credit or encashment is judged under the approved version in force on its own date, not today&apos;s.
      </p>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
        <Field label="Leave type">
          <Select value={code} onChange={(e) => setCode(e.target.value)}>
            {codes.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="As on date">
          <DateInput value={asOf} onChange={setAsOf} />
        </Field>
        <Button type="button" variant="secondary" loading={busy} onClick={() => void run()}>Show policy</Button>
      </div>
      {error && <div style={{ marginTop: 12 }}><Alert variant="danger">{error}</Alert></div>}
      {result && (
        <div style={{ marginTop: 16 }}>
          <h3 style={{ fontSize: 14, margin: "0 0 8px" }}>{result.leaveTypeCode} on {formatIndianDate(result.asOf)}</h3>
          {result.version ? (
            <DetailList items={policyDetailItems(result.version)} ariaLabel="Policy in force" />
          ) : (
            <Alert variant="info">No policy is on record for this leave type on that date.</Alert>
          )}
        </div>
      )}
    </Card>
  );
}
