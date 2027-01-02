import { formatShortId } from "@/lib/formatters";
import { NewAppealButton } from "../_components/RecordForms";
import { StListPage } from "../_components/StListPage";
import { humanize } from "../_data/format";
import { stList } from "../_data/loaders";
import { orderOptions } from "../_data/options";
import type { Appeal, TransferOrder } from "../_data/types";

export const dynamic = "force-dynamic";

export default async function AppealsPage() {
  const [res, orders] = await Promise.all([stList<Appeal>("appeals"), stList<TransferOrder>("orders")]);
  const rows = res.data.map((a) => ({
    id: a.id,
    ref: formatShortId(a.id),
    order: formatShortId(a.orderId),
    employee: formatShortId(a.employeeId),
    ground: a.groundCode ?? "—",
    outcome: a.outcome ? humanize(a.outcome) : "Awaiting decision",
    status: a.status,
    createdAt: a.createdAt ?? "",
  }));
  return (
    <StListPage
      title="Appeals"
      subtitle="Appeals against published orders. An appeal is decided by an authority above the one that approved the order."
      result={res}
      rows={rows}
      area="appeals"
      actions={<NewAppealButton orders={orderOptions(orders.data)} />}
      rowHrefPrefix="/smarttransfer/appeals/"
      emptyTitle="No appeals yet"
      emptyMessage="An employee can appeal a published transfer order."
      columns={[
        { key: "ref", label: "Appeal" },
        { key: "order", label: "Order" },
        { key: "employee", label: "Employee", hideOnMobile: true },
        { key: "ground", label: "Ground" },
        { key: "outcome", label: "Outcome" },
        { key: "status", label: "Status", cellType: "status" },
        { key: "createdAt", label: "Filed", cellType: "date", hideOnMobile: true },
      ]}
    />
  );
}
