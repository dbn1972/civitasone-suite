"use client";

import { DataTable, StatusPill } from "@/app/_components/ds";
import { formatIndianDate, formatMoney, formatShortId } from "@/lib/formatters";
import { CLAIM_STATUS_LABEL, CLAIM_STATUS_TONE } from "../govt-advances/_data/labels";
import { CLAIM_TYPE_SHORT } from "./_data/labels";
import type { ClaimType } from "./_data/types";

export type ClaimListRow = {
  id: string;
  claimNo: string;
  employeeLabel: string;
  claimType: ClaimType;
  claimedMinor: number;
  entitlementMinor: number;
  approvedMinor: number | null;
  status: string;
  createdAt: string | null;
};

export function ClaimsTable({ rows }: { rows: ClaimListRow[] }) {
  return (
    <DataTable<ClaimListRow>
      caption="Employee claims"
      columns={[
        { key: "claimNo", label: "Claim no.", render: (r) => r.claimNo || formatShortId(r.id, { upper: true }) },
        { key: "employeeLabel", label: "Employee" },
        { key: "claimType", label: "Type", render: (r) => CLAIM_TYPE_SHORT[r.claimType] },
        { key: "claimedMinor", label: "Claimed", align: "right", render: (r) => formatMoney(r.claimedMinor) },
        { key: "entitlementMinor", label: "Entitled", align: "right", render: (r) => formatMoney(r.entitlementMinor) },
        { key: "approvedMinor", label: "Approved", align: "right", render: (r) => formatMoney(r.approvedMinor) },
        { key: "status", label: "Status", render: (r) => <StatusPill status={r.status} label={CLAIM_STATUS_LABEL[r.status] ?? r.status} variant={CLAIM_STATUS_TONE[r.status] ?? "info"} /> },
        { key: "createdAt", label: "Submitted on", render: (r) => formatIndianDate(r.createdAt) },
      ]}
      rows={rows}
      rowHref={(r) => `/hr/payroll/claims/${r.id}`}
      identifyingColumnKey="claimNo"
      sortable
      filterable
      filterPlaceholder="Search by employee, type or number"
      pageSize={25}
      emptyIcon="🧾"
      emptyTitle="No claims found"
      emptyMessage="Claims that are submitted will appear here."
    />
  );
}
