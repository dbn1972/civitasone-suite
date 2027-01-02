"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Card, DateInput, Field, Input, Select } from "@/app/_components/ds";
import { EmployeePicker } from "@/app/_components/EmployeePicker";
import { createRequest, type NewRequestBody } from "../_data/client";
import { requestSchema } from "../_data/schemas";
import { useStCommand } from "../_data/useStCommand";
import { CommandNotice } from "./CommandNotice";
import { PostField } from "./PostField";
import { zodFieldErrors } from "./forms";

type Opt = { id: string; label: string };

const EMPTY = {
  cycleId: "",
  employeeId: "",
  movementKind: "inter_district",
  initiation: "self",
  reasonCode: "",
  cadre: "",
  district: "",
  currentPostSince: "",
  disciplinaryHold: false,
  designation: "",
  sourceOfficeId: "",
  targetCadre: "",
  targetDistrict: "",
  targetOrg: "",
  targetPostId: "",
  periodMonths: "",
  lienRetained: true,
  foreignServiceTermsRef: "",
  cadreChangeConsent: false,
};

const opt = (s: string): string | undefined => (s.trim() ? s.trim() : undefined);

/** New transfer request: profile snapshot, target, and (for deputation / inter-cadre) the movement terms. */
export function RequestForm({ cycles }: { cycles: Opt[] }) {
  const cmd = useStCommand();
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const text = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const kind = f.movementKind;

  function submit() {
    const target = {
      ...(opt(f.targetCadre) ? { cadre: opt(f.targetCadre) } : {}),
      ...(opt(f.targetDistrict) ? { district: opt(f.targetDistrict) } : {}),
      ...(kind === "deputation" && opt(f.targetOrg) ? { org: opt(f.targetOrg) } : {}),
      ...(opt(f.targetPostId) ? { postId: opt(f.targetPostId) } : {}),
    };
    const terms =
      kind === "deputation"
        ? {
            ...(f.periodMonths ? { periodMonths: Number(f.periodMonths) } : {}),
            lienRetained: f.lienRetained,
            ...(opt(f.foreignServiceTermsRef) ? { foreignServiceTermsRef: opt(f.foreignServiceTermsRef) } : {}),
          }
        : kind === "inter_cadre"
          ? { cadreChangeConsent: f.cadreChangeConsent }
          : undefined;
    const parsed = requestSchema.safeParse({
      cycleId: f.cycleId,
      employeeId: f.employeeId,
      movementKind: f.movementKind,
      initiation: f.initiation,
      reasonCode: f.reasonCode,
      profile: {
        cadre: f.cadre,
        district: f.district,
        currentPostSince: f.currentPostSince ? `${f.currentPostSince}T00:00:00.000Z` : "",
        disciplinaryHold: f.disciplinaryHold,
        ...(opt(f.designation) ? { designation: opt(f.designation) } : {}),
        ...(opt(f.sourceOfficeId) ? { sourceOfficeId: opt(f.sourceOfficeId) } : {}),
      },
      target,
      ...(terms ? { terms } : {}),
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    void cmd.submit(() => createRequest(parsed.data as NewRequestBody));
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      style={{ display: "grid", gap: 16 }}
    >
      <Card title="Who and which cycle" padding>
        <div style={{ display: "grid", gap: 12, maxWidth: 560 }}>
          <Field label="Transfer cycle" required error={errors.cycleId}>
            <Select value={f.cycleId} onChange={text("cycleId")}>
              <option value="">Choose a cycle</option>
              {cycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Employee" required error={errors.employeeId}>
            <EmployeePicker value={f.employeeId || null} onChange={(id) => setF((p) => ({ ...p, employeeId: id ?? "" }))} />
          </Field>
          <Field label="Kind of movement" required error={errors.movementKind}>
            <Select value={f.movementKind} onChange={text("movementKind")}>
              <option value="inter_district">Inter-district</option>
              <option value="inter_cadre">Inter-cadre</option>
              <option value="deputation">Deputation</option>
            </Select>
          </Field>
          <Field label="Raised by" required>
            <Select value={f.initiation} onChange={text("initiation")}>
              <option value="self">The employee (on request)</option>
              <option value="admin">Administration</option>
              <option value="policy">Policy (routine rotation)</option>
            </Select>
          </Field>
          <Field label="Reason" required error={errors.reasonCode} hint="A short reason code, up to 64 characters.">
            <Input value={f.reasonCode} onChange={text("reasonCode")} maxLength={64} />
          </Field>
        </div>
      </Card>

      <Card title="Current posting" padding>
        <div style={{ display: "grid", gap: 12, maxWidth: 560 }}>
          <Field label="Cadre" required error={errors["profile.cadre"]}>
            <Input value={f.cadre} onChange={text("cadre")} maxLength={120} />
          </Field>
          <Field label="District" required error={errors["profile.district"]}>
            <Input value={f.district} onChange={text("district")} maxLength={120} />
          </Field>
          <Field label="In the current post since" required error={errors["profile.currentPostSince"]}>
            <DateInput value={f.currentPostSince} onChange={(iso) => setF((p) => ({ ...p, currentPostSince: iso }))} />
          </Field>
          <Field label="Designation" error={errors["profile.designation"]}>
            <Input value={f.designation} onChange={text("designation")} maxLength={120} />
          </Field>
          <Field label="Current office id" error={errors["profile.sourceOfficeId"]} hint="Optional. Paste the office id.">
            <Input value={f.sourceOfficeId} onChange={text("sourceOfficeId")} autoComplete="off" />
          </Field>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
            <input type="checkbox" checked={f.disciplinaryHold} onChange={(e) => setF((p) => ({ ...p, disciplinaryHold: e.target.checked }))} />
            Employee is under a disciplinary hold
          </label>
        </div>
      </Card>

      <Card title="Where to" padding>
        <div style={{ display: "grid", gap: 12, maxWidth: 560 }}>
          {kind !== "deputation" && (
            <>
              <Field label={kind === "inter_cadre" ? "Target cadre" : "Target cadre (optional)"} error={errors["target.cadre"]}>
                <Input value={f.targetCadre} onChange={text("targetCadre")} maxLength={120} />
              </Field>
              <Field label="Target district" error={errors["target.district"]}>
                <Input value={f.targetDistrict} onChange={text("targetDistrict")} maxLength={120} />
              </Field>
            </>
          )}
          {kind === "deputation" && (
            <Field label="Borrowing organisation" required error={errors["target.org"]}>
              <Input value={f.targetOrg} onChange={text("targetOrg")} maxLength={200} />
            </Field>
          )}
          <Field label="Target post (optional)" error={errors["target.postId"]}>
            <PostField value={f.targetPostId} onChange={(id) => setF((p) => ({ ...p, targetPostId: id }))} />
          </Field>
        </div>
      </Card>

      {kind === "deputation" && (
        <Card title="Deputation terms" padding>
          <div style={{ display: "grid", gap: 12, maxWidth: 560 }}>
            <Field label="Period (months)" required error={errors["terms.periodMonths"]}>
              <Input inputMode="numeric" value={f.periodMonths} onChange={text("periodMonths")} />
            </Field>
            <Field label="Foreign-service terms reference" required error={errors["terms.foreignServiceTermsRef"]}>
              <Input value={f.foreignServiceTermsRef} onChange={text("foreignServiceTermsRef")} maxLength={200} />
            </Field>
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
              <input type="checkbox" checked={f.lienRetained} onChange={(e) => setF((p) => ({ ...p, lienRetained: e.target.checked }))} />
              The employee keeps their lien on the parent post
            </label>
          </div>
        </Card>
      )}

      {kind === "inter_cadre" && (
        <Card title="Change of cadre" padding>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
            <input type="checkbox" checked={f.cadreChangeConsent} onChange={(e) => setF((p) => ({ ...p, cadreChangeConsent: e.target.checked }))} />
            The employee has consented to the change of cadre
          </label>
        </Card>
      )}

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Button type="submit" variant="primary" disabled={cmd.isBusy}>
          Create request
        </Button>
        <Link className="btn ghost" href="/smarttransfer/requests">
          Back to requests
        </Link>
      </div>
      <CommandNotice cmd={cmd} />
    </form>
  );
}
