"use client";

import { DataTable, StatusPill } from "@/app/_components/ds";
import { formatMoney, formatPeriod } from "@/lib/formatters";
import { SCHEDULE_KIND_LABEL, SCHEDULE_STATUS_LABEL, SCHEDULE_STATUS_TONE } from "../_data/labels";
import type { ScheduleRow } from "../_data/types";

type Row = ScheduleRow & { remainingMinor: number };

export function ScheduleTable({ rows }: { rows: ScheduleRow[] }) {
  const data: Row[] = rows.map((r) => ({ ...r, remainingMinor: Math.max(r.amountMinor - r.deductedMinor, 0) }));
  return (
    <DataTable<Row>
      caption="Recovery schedule"
      columns={[
        { key: "seq", label: "#" },
        { key: "kind", label: "Recovers", render: (r) => SCHEDULE_KIND_LABEL[r.kind] ?? r.kind },
        { key: "duePeriod", label: "Month", render: (r) => formatPeriod(r.duePeriod) },
        { key: "amountMinor", label: "Due", align: "right", render: (r) => formatMoney(r.amountMinor) },
        { key: "deductedMinor", label: "Deducted", align: "right", render: (r) => formatMoney(r.deductedMinor) },
        { key: "remainingMinor", label: "Balance", align: "right", render: (r) => formatMoney(r.remainingMinor) },
        { key: "status", label: "Status", render: (r) => <StatusPill status={r.status} label={SCHEDULE_STATUS_LABEL[r.status] ?? r.status} variant={SCHEDULE_STATUS_TONE[r.status] ?? "info"} /> },
      ]}
      rows={data}
      pageSize={24}
      emptyTitle="No schedule yet"
      emptyMessage="The recovery schedule is built when the advance is sanctioned."
    />
  );
}
