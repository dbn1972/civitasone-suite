import { formatShortId } from "@/lib/formatters";
import { RecordRelievingButton } from "../_components/RecordForms";
import { StListPage } from "../_components/StListPage";
import { stList } from "../_data/loaders";
import { orderOptions } from "../_data/options";
import type { Relieving, TransferOrder } from "../_data/types";

export const dynamic = "force-dynamic";

export default async function RelievingPage() {
  const [res, orders] = await Promise.all([stList<Relieving>("relievings"), stList<TransferOrder>("orders")]);
  const rows = res.data.map((r) => ({
    id: r.id,
    ref: formatShortId(r.id),
    order: formatShortId(r.orderId),
    employee: formatShortId(r.employeeId),
    office: r.sourceOfficeId ? formatShortId(r.sourceOfficeId) : "—",
    date: r.relievedOn ?? "",
    status: r.status,
  }));
  return (
    <StListPage
      title="Relieving records"
      subtitle="One record per published order. A record starts pending and is completed when the step is recorded."
      result={res}
      rows={rows}
      area="relieving records"
      actions={<RecordRelievingButton orders={orderOptions(orders.data)} />}
      emptyTitle="No relieving records yet"
      emptyMessage="Records appear here once an order has been published."
      columns={[
        { key: "ref", label: "Record" },
        { key: "order", label: "Order" },
        { key: "employee", label: "Employee" },
        { key: "office", label: "Relieved from office", hideOnMobile: true },
        { key: "date", label: "Relieved on", cellType: "datetime" },
        { key: "status", label: "Status", cellType: "status" },
      ]}
    />
  );
}
