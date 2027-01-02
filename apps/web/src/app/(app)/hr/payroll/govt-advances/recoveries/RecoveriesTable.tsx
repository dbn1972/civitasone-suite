"use client";

import Link from "next/link";
import { DataTable } from "@/app/_components/ds";
import { formatMoney, formatPeriod } from "@/lib/formatters";
import { SCHEDULE_KIND_LABEL } from "../_data/labels";

export type RecoveryRow = {
  key: string;
  advanceId: string;
  advanceNo: string;
  employeeLabel: string;
  kind: string;
  duePeriod: string;
  remainingMinor: number;
};

export function RecoveriesTable({ rows }: { rows: RecoveryRow[] }) {
  return (
    <DataTable<RecoveryRow>
      caption="Advance instalments due for recovery"
      columns={[
        { key: "advanceNo", label: "Advance", render: (r) => <Link href={`/hr/payroll/govt-advances/${r.advanceId}`}>{r.advanceNo || "Open advance"}</Link> },
        { key: "employeeLabel", label: "Employee" },
        { key: "kind", label: "Recovers", render: (r) => SCHEDULE_KIND_LABEL[r.kind] ?? r.kind },
        { key: "duePeriod", label: "Due month", render: (r) => formatPeriod(r.duePeriod) },
        { key: "remainingMinor", label: "To deduct", align: "right", render: (r) => formatMoney(r.remainingMinor) },
      ]}
      rows={rows}
      sortable
      filterable
      filterPlaceholder="Search by employee or advance"
      pageSize={25}
      emptyIcon="🗓"
      emptyTitle="Nothing due"
      emptyMessage="No advance instalments are waiting to be recovered up to this month."
    />
  );
}
