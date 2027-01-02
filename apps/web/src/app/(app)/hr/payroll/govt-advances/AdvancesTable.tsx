"use client";

import { DataTable, StatusPill } from "@/app/_components/ds";
import { formatIndianDate, formatMoney, formatShortId } from "@/lib/formatters";
import { ADVANCE_STATUS_LABEL, ADVANCE_STATUS_TONE } from "./_data/labels";

export type AdvanceListRow = {
  id: string;
  advanceNo: string;
  employeeLabel: string;
  typeName: string;
  requestedMinor: number;
  sanctionedMinor: number | null;
  status: string;
  createdAt: string | null;
};

export function AdvancesTable({ rows }: { rows: AdvanceListRow[] }) {
  return (
    <DataTable<AdvanceListRow>
      caption="Government advances"
      columns={[
        { key: "advanceNo", label: "Advance no.", render: (r) => r.advanceNo || formatShortId(r.id, { upper: true }) },
        { key: "employeeLabel", label: "Employee" },
        { key: "typeName", label: "Type" },
        { key: "requestedMinor", label: "Requested", align: "right", render: (r) => formatMoney(r.requestedMinor) },
        { key: "sanctionedMinor", label: "Sanctioned", align: "right", render: (r) => formatMoney(r.sanctionedMinor) },
        {
          key: "status",
          label: "Status",
          render: (r) => <StatusPill status={r.status} label={ADVANCE_STATUS_LABEL[r.status] ?? r.status} variant={ADVANCE_STATUS_TONE[r.status] ?? "info"} />,
        },
        { key: "createdAt", label: "Applied on", render: (r) => formatIndianDate(r.createdAt) },
      ]}
      rows={rows}
      rowHref={(r) => `/hr/payroll/govt-advances/${r.id}`}
      identifyingColumnKey="advanceNo"
      sortable
      filterable
      filterPlaceholder="Search by employee, type or number"
      pageSize={25}
      emptyIcon="💼"
      emptyTitle="No advances found"
      emptyMessage="Advances that are applied for will appear here."
    />
  );
}
