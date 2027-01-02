import Link from "next/link";
import { formatShortId } from "@/lib/formatters";
import { StListPage } from "../_components/StListPage";
import { humanize, movementLabel } from "../_data/format";
import { stList } from "../_data/loaders";
import type { TransferRequest } from "../_data/types";
import { AUTHORITY_LABEL } from "../_roles";

export const dynamic = "force-dynamic";

export default async function RequestsPage() {
  const res = await stList<TransferRequest>("requests");
  const rows = res.data.map((r) => ({
    id: r.id,
    ref: formatShortId(r.id),
    employee: formatShortId(r.employeeId),
    movement: movementLabel(r.movementKind),
    initiation: humanize(r.initiation),
    authority: r.requiredAuthority ? (AUTHORITY_LABEL[r.requiredAuthority] ?? humanize(r.requiredAuthority)) : "—",
    status: r.status,
    createdAt: r.createdAt ?? "",
  }));
  return (
    <StListPage
      title="Transfer requests"
      subtitle="Requests raised in a cycle. Open one to submit it or check eligibility."
      result={res}
      rows={rows}
      area="transfer requests"
      actions={
        <Link className="btn primary" href="/smarttransfer/requests/new">
          New request
        </Link>
      }
      rowHrefPrefix="/smarttransfer/requests/"
      emptyTitle="No transfer requests yet"
      emptyMessage="Raise a request for an employee to start a transfer."
      columns={[
        { key: "ref", label: "Request" },
        { key: "employee", label: "Employee" },
        { key: "movement", label: "Movement" },
        { key: "initiation", label: "Raised by", hideOnMobile: true },
        { key: "authority", label: "Approving authority", hideOnMobile: true },
        { key: "status", label: "Status", cellType: "status" },
        { key: "createdAt", label: "Raised", cellType: "date", hideOnMobile: true },
      ]}
    />
  );
}
