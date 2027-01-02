"use client";

/** GenerateCadreListForm -- rank a cadre as of a date (POST /v1/hrms/seniority/cadre-lists, 202). Each run creates a new list VERSION. */
import { useState } from "react";
import { AcceptedNotice, Button, Card, DateInput, Field, Select } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import type { AcceptedReceipt } from "../../pension/_data/http";
import { generateCadreList } from "../cases/_data/client";
import type { NamedOption } from "../cases/_data/types";

export function GenerateCadreListForm({ designations, departments }: { designations: NamedOption[]; departments: NamedOption[] }) {
  const accepted = useAcceptedWrite<AcceptedReceipt>();
  const [designationId, setDesignationId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [asOf, setAsOf] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!designationId) {
      setError("Pick the grade to rank.");
      return;
    }
    setError(undefined);
    await accepted.run(() =>
      generateCadreList({ designationId, ...(departmentId ? { departmentId } : {}), ...(asOf ? { asOf } : {}) }),
    );
  }

  return (
    <Card title="Generate a seniority list" padding>
      <p style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 0 }}>
        Ranks everyone in a grade by date in grade, with a recorded tie-break. Each run adds a new version; earlier versions are kept.
      </p>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <Field label="Grade" required {...(error ? { error } : {})}>
            <Select value={designationId} onChange={(e) => setDesignationId(e.target.value)}>
              <option value="">Select a grade</option>
              {designations.map((d) => (
                <option key={d.id} value={d.id}>{d.code ? `${d.name} (${d.code})` : d.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Department (optional)">
            <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="As on (optional)" hint="Defaults to today.">
            <DateInput value={asOf} onChange={setAsOf} />
          </Field>
          <Button type="submit" loading={accepted.isBusy}>Generate list</Button>
        </div>
      </form>
      <div style={{ marginTop: 12 }}>
        <AcceptedNotice {...accepted.noticeProps} message="Seniority list requested. The new version will appear in the list shortly." />
      </div>
    </Card>
  );
}
