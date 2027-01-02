import { formatShortId } from "@/lib/formatters";
import { RecordJoiningButton } from "../_components/RecordForms";
import { StListPage } from "../_components/StListPage";
import { stList } from "../_data/loaders";
import { orderOptions } from "../_data/options";
import type { Joining, TransferOrder } from "../_data/types";

export const dynamic = "force-dynamic";

export default async function JoiningPage() {
  const [res, orders] = await Promise.all([stList<Joining>("joinings"), stList<TransferOrder>("orders")]);
  const rows = res.data.map((r) => ({
    id: r.id,
    ref: formatShortId(r.id),
    order: formatShortId(r.orderId),
    employee: formatShortId(r.employeeId),
    office: r.destOfficeId ? formatShortId(r.destOfficeId) : "—",
    date: r.joinedOn ?? "",
    status: r.status,
  }));
  return (
    <StListPage
      title="Joining records"
      subtitle="One record per published order. A record starts pending and is completed when the step is recorded."
      result={res}
      rows={rows}
      area="joining records"
      actions={<RecordJoiningButton orders={orderOptions(orders.data)} />}
      emptyTitle="No joining records yet"
      emptyMessage="Records appear here once an order has been published."
      columns={[
        { key: "ref", label: "Record" },
        { key: "order", label: "Order" },
        { key: "employee", label: "Employee" },
        { key: "office", label: "Joined office", hideOnMobile: true },
        { key: "date", label: "Joined on", cellType: "datetime" },
        { key: "status", label: "Status", cellType: "status" },
      ]}
    />
  );
}
