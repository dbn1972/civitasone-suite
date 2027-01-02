"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, DataTable, DateInput, Field, Select, SummaryStrip } from "@/app/_components/ds";
import { formatIndianDate, formatMoney } from "@/lib/formatters";
import { registerHref } from "./_data/nav";
import {
  GROUP_BY_LABEL,
  REPORT_LABEL,
  type BudgetReport,
  type GroupBy,
  type ReportData,
  type ReportKind,
  type StrengthReport,
  type VacancyReport,
} from "./_data/types";

type Row = Record<string, unknown>;

export function ReportsTab({
  kind,
  asOf,
  groupBy,
  report,
}: {
  kind: ReportKind;
  asOf: string;
  groupBy: GroupBy;
  report: ReportData;
}) {
  const router = useRouter();
  const [draftKind, setDraftKind] = useState<ReportKind>(kind);
  const [draftAsOf, setDraftAsOf] = useState(asOf);
  const [draftGroupBy, setDraftGroupBy] = useState<GroupBy>(groupBy);
  const groupLabel = GROUP_BY_LABEL[groupBy];

  return (
    <>
      <Card title="Report" padding>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!draftAsOf) return;
            router.push(registerHref({ tab: "reports", report: draftKind, asOf: draftAsOf, groupBy: draftGroupBy }));
          }}
          style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}
        >
          <Field label="Report">
            <Select value={draftKind} onChange={(e) => setDraftKind(e.target.value as ReportKind)}>
              {(Object.keys(REPORT_LABEL) as ReportKind[]).map((k) => (
                <option key={k} value={k}>
                  {REPORT_LABEL[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="As of date" required>
            <DateInput value={draftAsOf} onChange={setDraftAsOf} />
          </Field>
          <Field label="Group by">
            <Select value={draftGroupBy} onChange={(e) => setDraftGroupBy(e.target.value as GroupBy)}>
              {(Object.keys(GROUP_BY_LABEL) as GroupBy[]).map((g) => (
                <option key={g} value={g}>
                  {GROUP_BY_LABEL[g]}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" disabled={!draftAsOf}>
            Show report
          </Button>
        </form>
      </Card>

      <Card title={`${REPORT_LABEL[kind]} as of ${formatIndianDate(asOf)}, by ${groupLabel.toLowerCase()}`} padding>
        {kind === "strength" && <StrengthTable report={report as StrengthReport} groupLabel={groupLabel} />}
        {kind === "vacancies" && <VacancyTable report={report as VacancyReport} groupLabel={groupLabel} />}
        {kind === "budget" && <BudgetTable report={report as BudgetReport} groupLabel={groupLabel} />}
      </Card>
    </>
  );
}

function StrengthTable({ report, groupLabel }: { report: StrengthReport; groupLabel: string }) {
  return (
    <>
      <SummaryStrip ariaLabel="Strength summary" items={[{ label: "sanctioned posts in total", value: report.totalSanctioned }]} />
      <DataTable<Row>
        caption="Sanctioned strength"
        rows={report.rows as unknown as Row[]}
        rowKey={(r) => String(r.key)}
        emptyIcon="📊"
        emptyTitle="No posts in force on this date"
        emptyMessage="Pick a later date, or propose posts first."
        columns={[
          { key: "label", label: groupLabel },
          { key: "lines", label: "Sanction lines", align: "right" },
          { key: "sanctioned", label: "Sanctioned posts", align: "right" },
        ]}
      />
    </>
  );
}

function VacancyTable({ report, groupLabel }: { report: VacancyReport; groupLabel: string }) {
  const t = report.totals;
  return (
    <>
      <SummaryStrip
        ariaLabel="Vacancy summary"
        items={[
          { label: "sanctioned", value: t.sanctioned },
          { label: "filled", value: t.filled },
          { label: "vacant", value: t.vacant, tone: t.vacant > 0 ? "warn" : "good" },
          t.excess > 0 ? { label: "over strength", value: t.excess, tone: "bad" } : null,
        ]}
      />
      {t.unreportedLines > 0 && (
        <p role="note" style={{ fontSize: 12.5, color: "var(--ink2)", margin: "8px 0" }}>
          {t.unreportedLines} sanction line{t.unreportedLines === 1 ? " has" : "s have"} no filled count recorded and{" "}
          {t.unreportedLines === 1 ? "is" : "are"} counted as fully vacant. Record a filled count on the post page to correct this.
        </p>
      )}
      <DataTable<Row>
        caption="Vacancies"
        rows={report.rows as unknown as Row[]}
        rowKey={(r) => String(r.key)}
        emptyIcon="📊"
        emptyTitle="No posts in force on this date"
        emptyMessage="Pick a later date, or propose posts first."
        columns={[
          { key: "label", label: groupLabel },
          { key: "sanctioned", label: "Sanctioned", align: "right" },
          { key: "filled", label: "Filled", align: "right" },
          { key: "vacant", label: "Vacant", align: "right" },
          { key: "excess", label: "Over strength", align: "right" },
          { key: "unreportedLines", label: "Lines not reported", align: "right" },
        ]}
      />
    </>
  );
}

function BudgetTable({ report, groupLabel }: { report: BudgetReport; groupLabel: string }) {
  return (
    <>
      <SummaryStrip ariaLabel="Budget summary" items={[{ label: "annual salary budget", value: formatMoney(report.totalPaise) }]} />
      <p role="note" style={{ fontSize: 12.5, color: "var(--ink2)", margin: "8px 0" }}>
        Budget is sanctioned posts multiplied by the annual pay and allowances entered on each post. It is not based on posts actually filled.
      </p>
      <DataTable<Row>
        caption="Salary budget"
        rows={report.rows as unknown as Row[]}
        rowKey={(r) => String(r.key)}
        emptyIcon="📊"
        emptyTitle="No posts in force on this date"
        emptyMessage="Pick a later date, or propose posts first."
        columns={[
          { key: "label", label: groupLabel },
          { key: "sanctioned", label: "Sanctioned posts", align: "right" },
          { key: "payPaise", label: "Annual pay", align: "right", render: (r) => formatMoney(String(r.payPaise)) },
          { key: "allowancesPaise", label: "Annual allowances", align: "right", render: (r) => formatMoney(String(r.allowancesPaise)) },
          { key: "totalPaise", label: "Total", align: "right", render: (r) => formatMoney(String(r.totalPaise)) },
        ]}
      />
    </>
  );
}
