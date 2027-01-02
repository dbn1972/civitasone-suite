import { formatShortId } from "@/lib/formatters";
import { GenerateOrderButton } from "../_components/RecordForms";
import { StListPage } from "../_components/StListPage";
import { movementLabel } from "../_data/format";
import { stList } from "../_data/loaders";
import type { TransferOrder } from "../_data/types";
import { AUTHORITY_LABEL } from "../_roles";

export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  const res = await stList<TransferOrder>("orders");
  const rows = res.data.map((o) => ({
    id: o.id,
    number: o.orderNumber ?? formatShortId(o.id),
    employee: formatShortId(o.employeeId),
    movement: movementLabel(o.movementKind),
    authority: o.requiredAuthority ? (AUTHORITY_LABEL[o.requiredAuthority] ?? o.requiredAuthority) : "—",
    effectiveDate: o.effectiveDate ?? "",
    status: o.status,
  }));
  return (
    <StListPage
      title="Transfer orders"
      subtitle="Orders move from drafted to approved by a different officer, then published. Open one to act on it."
      result={res}
      rows={rows}
      area="transfer orders"
      actions={<GenerateOrderButton />}
      rowHrefPrefix="/smarttransfer/orders/"
      emptyTitle="No transfer orders yet"
      emptyMessage="Orders are generated from accepted assignments."
      columns={[
        { key: "number", label: "Order" },
        { key: "employee", label: "Employee" },
        { key: "movement", label: "Movement", hideOnMobile: true },
        { key: "authority", label: "Approving authority", hideOnMobile: true },
        { key: "effectiveDate", label: "Effective", cellType: "date" },
        { key: "status", label: "Status", cellType: "status" },
      ]}
    />
  );
}
