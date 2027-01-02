"use client";

/** NewPensionCaseForm -- open a retirement case (POST /v1/hrms/pension-cases, 202). The case is computed as soon as the command is applied. */
import { useState } from "react";
import Link from "next/link";
import { AcceptedNotice, Button, Card } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import type { AcceptedReceipt } from "../_data/http";
import { openPensionCase } from "../_data/client";
import { EMPTY_CASE, validateCase, type CaseFormValues } from "../_data/pensionSchema";
import { CaseFields } from "./CaseFields";

export function NewPensionCaseForm() {
  const accepted = useAcceptedWrite<AcceptedReceipt>();
  const [values, setValues] = useState<CaseFormValues>(EMPTY_CASE);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const done = accepted.phase === "accepted" || accepted.phase === "confirmed";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = validateCase(values);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    await accepted.run(() => openPensionCase(r.data));
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <AcceptedNotice {...accepted.noticeProps} message="Case opened. It will appear in the pension case list once it has been computed." />
      {done && <p style={{ fontSize: 13 }}><Link href="/hr/pension/cases">Go to pension cases</Link></p>}
      <Card title="Retirement details" padding>
        <CaseFields values={values} errors={errors} withEmployee onChange={(k, v) => setValues((p) => ({ ...p, [k]: v }))} />
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <Button type="submit" loading={accepted.isBusy} disabled={done}>Open and compute</Button>
          <Link className="btn ghost" href="/hr/pension/cases">Cancel</Link>
        </div>
      </Card>
    </form>
  );
}
