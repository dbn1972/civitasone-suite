"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { AcceptedNotice, Alert, Button, Card, DateInput, Field, Input, Select, TabPanel, Tabs } from "@/app/_components/ds";
import { EmployeePicker } from "@/app/_components/EmployeePicker";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import { useWriteError } from "../../govt-advances/_data/usePayrollWriteError";
import { previewEntitlement, submitClaim } from "../_data/client";
import { CLAIM_TYPE_LABEL, JOURNEY_LABEL, RELATION_LABEL } from "../_data/labels";
import { CLAIM_TYPES } from "../_data/types";
import { buildClaimBody, emptyClaimForm, type ClaimFormState } from "../_data/validation";
import { EntitlementPreview, type PreviewState } from "./EntitlementPreview";

const PREVIEW_DEBOUNCE_MS = 350;
const TAB_LABELS = CLAIM_TYPES.map((t) => CLAIM_TYPE_LABEL[t]);

export function ClaimForm({ selfEmployee }: { selfEmployee: { id: string; label: string } | null }) {
  const accepted = useAcceptedWrite();
  const writeError = useWriteError("claim");
  const previewError = useWriteError("entitlement preview");
  const [form, setForm] = useState<ClaimFormState>(() => emptyClaimForm(selfEmployee?.id ?? null));
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<PreviewState>({ kind: "idle" });
  const seq = useRef(0);
  const previewErrorRef = useRef(previewError.handle);
  previewErrorRef.current = previewError.handle;

  const built = useMemo(() => buildClaimBody(form), [form]);
  const errors = built.ok ? {} : built.errors;
  const shown = (field: string): string | undefined => (showErrors ? errors[field] : undefined);
  const builtKey = built.ok ? JSON.stringify(built.body) : null;

  // Live entitlement preview: debounced POST /claims/entitlement-preview (no write) once the form is valid.
  useEffect(() => {
    if (builtKey === null) {
      seq.current += 1;
      setPreview({ kind: "idle" });
      return;
    }
    const mine = ++seq.current;
    const timer = setTimeout(async () => {
      setPreview({ kind: "loading" });
      try {
        const data = await previewEntitlement(JSON.parse(builtKey) as Record<string, unknown>);
        if (mine === seq.current) setPreview({ kind: "ready", data });
      } catch (err) {
        const message = await previewErrorRef.current(err);
        if (mine === seq.current) setPreview({ kind: "error", message });
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [builtKey]);

  const blockedByIssues = preview.kind === "ready" && preview.data.issues.length > 0;

  function patch<K extends "ltc" | "medical" | "cea" | "tada">(group: K, change: Partial<ClaimFormState[K]>) {
    setForm((f) => ({ ...f, [group]: { ...f[group], ...change } }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    writeError.clear();
    if (!built.ok) return setShowErrors(true);
    setBusy(true);
    try {
      await submitClaim(built.body);
      accepted.accept();
      setForm(emptyClaimForm(selfEmployee?.id ?? form.employeeId));
      setShowErrors(false);
    } catch (err) {
      await writeError.handle(err);
    } finally {
      setBusy(false);
    }
  }

  const activeLabel = CLAIM_TYPE_LABEL[form.claimType];
  const { ltc, medical, cea, tada } = form;

  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", alignItems: "start" }}>
      <Card padding>
        <form onSubmit={onSubmit} noValidate aria-label="New claim" style={{ display: "grid", gap: 16 }}>
          {selfEmployee ? (
            <p style={{ margin: 0 }}>Claiming for <strong>{selfEmployee.label}</strong></p>
          ) : (
            <Field label="Employee" required error={shown("employeeId") ?? writeError.fieldError("employeeId")}>
              <EmployeePicker value={form.employeeId} onChange={(id) => setForm((f) => ({ ...f, employeeId: id }))} directory="payroll" clearable />
            </Field>
          )}

          <Tabs
            tabs={TAB_LABELS}
            active={activeLabel}
            ariaLabel="Claim type"
            idPrefix="claim-type"
            onChange={(label) => {
              const next = CLAIM_TYPES.find((t) => CLAIM_TYPE_LABEL[t] === label);
              if (next) setForm((f) => ({ ...f, claimType: next }));
            }}
          />
          <TabPanel idPrefix="claim-type" active={activeLabel}>
            <div style={{ display: "grid", gap: 14 }}>
              {form.claimType === "ltc" && (
                <>
                  <Field label="Journey" required error={shown("journeyType")}>
                    <Select value={ltc.journeyType} onChange={(e) => patch("ltc", { journeyType: e.target.value as "hometown" | "all_india" })}>
                      {Object.entries(JOURNEY_LABEL).map(([v, l]) => (<option key={v} value={v}>{l}</option>))}
                    </Select>
                  </Field>
                  <Field label="Date of journey" required error={shown("journeyDate")}>
                    <DateInput value={ltc.journeyDate} onChange={(v) => patch("ltc", { journeyDate: v })} />
                  </Field>
                  <Field label="Number of travellers" required error={shown("travellers")}>
                    <Input inputMode="numeric" value={ltc.travellers} onChange={(e) => patch("ltc", { travellers: e.target.value })} />
                  </Field>
                  <Field label="Actual fare paid (₹)" required error={shown("actualFareMinor")}>
                    <Input inputMode="decimal" value={ltc.actualFare} onChange={(e) => patch("ltc", { actualFare: e.target.value })} />
                  </Field>
                  <Field label="Destination" error={shown("destination")}>
                    <Input maxLength={120} value={ltc.destination} onChange={(e) => patch("ltc", { destination: e.target.value })} />
                  </Field>
                </>
              )}
              {form.claimType === "medical" && (
                <>
                  <Field label="Patient" required error={shown("patientRelation")}>
                    <Select value={medical.patientRelation} onChange={(e) => patch("medical", { patientRelation: e.target.value as ClaimFormState["medical"]["patientRelation"] })}>
                      {Object.entries(RELATION_LABEL).map(([v, l]) => (<option key={v} value={v}>{l}</option>))}
                    </Select>
                  </Field>
                  <Field label="Treatment from" required error={shown("treatmentFrom")}>
                    <DateInput value={medical.treatmentFrom} onChange={(v) => patch("medical", { treatmentFrom: v })} />
                  </Field>
                  <Field label="Treatment to" required error={shown("treatmentTo")}>
                    <DateInput value={medical.treatmentTo} onChange={(v) => patch("medical", { treatmentTo: v })} />
                  </Field>
                  <Field label="Hospital or clinic" required error={shown("hospital")}>
                    <Input maxLength={160} value={medical.hospital} onChange={(e) => patch("medical", { hospital: e.target.value })} />
                  </Field>
                  <Field label="Amount billed (₹)" required error={shown("billedMinor")}>
                    <Input inputMode="decimal" value={medical.billed} onChange={(e) => patch("medical", { billed: e.target.value })} />
                  </Field>
                </>
              )}
              {form.claimType === "cea" && (
                <>
                  <Field label="Child's name" required error={shown("childRef")}>
                    <Input maxLength={80} value={cea.childRef} onChange={(e) => patch("cea", { childRef: e.target.value })} />
                  </Field>
                  <Field label="Academic year" required hint="For example 2025-26" error={shown("academicYear")}>
                    <Input value={cea.academicYear} maxLength={7} onChange={(e) => patch("cea", { academicYear: e.target.value })} />
                  </Field>
                  <Field label="Tuition fees (₹)" error={shown("tuitionFeesMinor")}>
                    <Input inputMode="decimal" value={cea.tuitionFees} onChange={(e) => patch("cea", { tuitionFees: e.target.value })} />
                  </Field>
                  <Field label="Hostel expense (₹)" error={shown("hostelExpenseMinor")}>
                    <Input inputMode="decimal" value={cea.hostelExpense} onChange={(e) => patch("cea", { hostelExpense: e.target.value })} />
                  </Field>
                </>
              )}
              {form.claimType === "tada" && (
                <>
                  <Field label="Tour from" required error={shown("tourFrom")}>
                    <DateInput value={tada.tourFrom} onChange={(v) => patch("tada", { tourFrom: v })} />
                  </Field>
                  <Field label="Tour to" required error={shown("tourTo")}>
                    <DateInput value={tada.tourTo} onChange={(v) => patch("tada", { tourTo: v })} />
                  </Field>
                  <Field label="Purpose of tour" required error={shown("purpose")}>
                    <Input maxLength={300} value={tada.purpose} onChange={(e) => patch("tada", { purpose: e.target.value })} />
                  </Field>
                  <Field label="Nights away" required error={shown("nights")}>
                    <Input inputMode="numeric" value={tada.nights} onChange={(e) => patch("tada", { nights: e.target.value })} />
                  </Field>
                  <Field label="Travel fare (₹)" error={shown("fareMinor")}>
                    <Input inputMode="decimal" value={tada.fare} onChange={(e) => patch("tada", { fare: e.target.value })} />
                  </Field>
                  <Field label="Lodging (₹)" error={shown("lodgingMinor")}>
                    <Input inputMode="decimal" value={tada.lodging} onChange={(e) => patch("tada", { lodging: e.target.value })} />
                  </Field>
                  <Field label="Daily allowance claimed (₹)" error={shown("dailyAllowanceClaimedMinor")}>
                    <Input inputMode="decimal" value={tada.dailyAllowance} onChange={(e) => patch("tada", { dailyAllowance: e.target.value })} />
                  </Field>
                </>
              )}
            </div>
          </TabPanel>

          {showErrors && !built.ok && <Alert variant="warning">Some details are missing or need a correction. Check the fields marked above.</Alert>}
          {writeError.message && <Alert variant="danger">{writeError.message}</Alert>}
          <AcceptedNotice {...accepted.noticeProps} message="Your claim has been received. It appears in the list once it is recorded." />
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <Button type="submit" variant="primary" loading={busy} disabled={blockedByIssues}>{busy ? "Submitting…" : "Submit claim"}</Button>
            <Link href="/hr/payroll/claims" className="btn ghost">Back to claims</Link>
          </div>
        </form>
      </Card>
      <EntitlementPreview state={preview} />
    </div>
  );
}
