import { formatShortId } from "@/lib/formatters";
import { StListPage } from "../_components/StListPage";
import { NewCycleButton } from "../_components/CycleForms";
import { stList } from "../_data/loaders";
import type { Cycle } from "../_data/types";

export const dynamic = "force-dynamic";

export default async function CyclesPage() {
  const res = await stList<Cycle>("cycles");
  const rows = res.data.map((c) => ({
    id: c.id,
    name: c.name,
    ref: formatShortId(c.id),
    status: c.status,
    opensAt: c.calendar?.opensAt ?? "",
    freezesAt: c.calendar?.freezesAt ?? "",
    closesAt: c.calendar?.closesAt ?? "",
  }));
  return (
    <StListPage
      title="Transfer cycles"
      subtitle="Each cycle has a calendar. Open a cycle to start taking requests."
      result={res}
      rows={rows}
      area="transfer cycles"
      actions={<NewCycleButton />}
      rowHrefPrefix="/smarttransfer/cycles/"
      emptyTitle="No transfer cycles yet"
      emptyMessage="Create the first cycle to begin planning transfers."
      columns={[
        { key: "name", label: "Cycle" },
        { key: "ref", label: "Ref", hideOnMobile: true },
        { key: "status", label: "Status", cellType: "status" },
        { key: "opensAt", label: "Opens", cellType: "datetime", hideOnMobile: true },
        { key: "freezesAt", label: "Freezes", cellType: "datetime", hideOnMobile: true },
        { key: "closesAt", label: "Closes", cellType: "datetime", hideOnMobile: true },
      ]}
    />
  );
}
