"use client";

/**
 * NewDpcCaseForm -- open a DPC case (POST /v1/hrms/dpc/cases, 202). Defaults follow the service's:
 * 3 years' feeder service, APAR benchmark grade 7 over the last 5 years. The case appears on the list once the
 * screening command has been applied.
 */
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AcceptedNotice, Button, Card, DateInput, Field, Input, Select, Textarea } from "@/app/_components/ds";
import { useAcceptedWrite } from "@/lib/useAcceptedWrite";
import type { AcceptedReceipt } from "../../pension/_data/http";
import { screenDpcCase } from "./_data/client";
import type { NamedOption } from "./_data/types";
import { EMPTY_SCREEN, validateScreen, type ScreenFormValues } from "./dpcSchema";

export function NewDpcCaseForm({ designations, departments }: { designations: NamedOption[]; departments: NamedOption[] }) {
  const t = useTranslations("dpc");
  const accepted = useAcceptedWrite<AcceptedReceipt>();
  const [v, setV] = useState<ScreenFormValues>(EMPTY_SCREEN);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof ScreenFormValues>(k: K, val: ScreenFormValues[K]) => setV((p) => ({ ...p, [k]: val }));
  const done = accepted.phase === "accepted" || accepted.phase === "confirmed";
  const err = (k: string) => (errors[k] ? { error: errors[k] } : {});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = validateScreen(v);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    await accepted.run(() => screenDpcCase(r.data));
  }

  const gradeOptions = designations.map((d) => (
    <option key={d.id} value={d.id}>{d.code ? `${d.name} (${d.code})` : d.name}</option>
  ));

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <AcceptedNotice {...accepted.noticeProps} message={t("caseForm.accepted")} />
      {done && <p style={{ fontSize: 13 }}><Link href="/hr/dpc/cases">{t("caseForm.goToCases")}</Link></p>}
      <Card title={t("caseForm.vacancyTitle")} padding>
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
          <Field label={t("caseForm.vacancyYear")} required {...err("vacancyYear")} hint={t("caseForm.vacancyYearHint")}>
            <Input value={v.vacancyYear} onChange={(e) => set("vacancyYear", e.target.value)} placeholder="2026-27" />
          </Field>
          <Field label={t("caseForm.vacancies")} required {...err("vacancies")}>
            <Input inputMode="numeric" value={v.vacancies} onChange={(e) => set("vacancies", e.target.value)} />
          </Field>
          <Field label={t("caseForm.feederGrade")} required {...err("feederDesignationId")}>
            <Select value={v.feederDesignationId} onChange={(e) => set("feederDesignationId", e.target.value)}>
              <option value="">{t("caseForm.selectFeeder")}</option>
              {gradeOptions}
            </Select>
          </Field>
          <Field label={t("caseForm.targetGrade")} required {...err("targetDesignationId")}>
            <Select value={v.targetDesignationId} onChange={(e) => set("targetDesignationId", e.target.value)}>
              <option value="">{t("caseForm.selectTarget")}</option>
              {gradeOptions}
            </Select>
          </Field>
          <Field label={t("caseForm.department")} hint={t("caseForm.departmentHint")}>
            <Select value={v.departmentId} onChange={(e) => set("departmentId", e.target.value)}>
              <option value="">{t("caseForm.allDepartments")}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("caseForm.asOf")} hint={t("caseForm.asOfHint")}>
            <DateInput value={v.asOf} onChange={(d) => set("asOf", d)} />
          </Field>
        </div>
      </Card>
      <Card title={t("caseForm.rulesTitle")} padding>
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          <Field label={t("caseForm.minService")} {...err("minQualifyingYears")}>
            <Input inputMode="decimal" value={v.minQualifyingYears} onChange={(e) => set("minQualifyingYears", e.target.value)} />
          </Field>
          <Field label={t("caseForm.aparBenchmark")} {...err("aparBenchmarkGrade")}>
            <Input inputMode="decimal" value={v.aparBenchmarkGrade} onChange={(e) => set("aparBenchmarkGrade", e.target.value)} />
          </Field>
          <Field label={t("caseForm.aparYears")} {...err("aparYears")}>
            <Input inputMode="numeric" value={v.aparYears} onChange={(e) => set("aparYears", e.target.value)} />
          </Field>
        </div>
        <div style={{ marginTop: 12 }}>
          <Field label={t("caseForm.remarks")} {...err("remarks")}>
            <Textarea rows={3} maxLength={1000} value={v.remarks} onChange={(e) => set("remarks", e.target.value)} />
          </Field>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <Button type="submit" loading={accepted.isBusy} disabled={done}>{t("caseForm.submit")}</Button>
          <Link className="btn ghost" href="/hr/dpc/cases">{t("caseForm.cancel")}</Link>
        </div>
      </Card>
    </form>
  );
}
