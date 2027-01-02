import Link from "next/link";
import { formatShortId } from "@/lib/formatters";
import { NewRunButton } from "../_components/RunForms";
import { StListPage } from "../_components/StListPage";
import { stList } from "../_data/loaders";
import { scenarioOptions } from "../_data/options";
import type { Run, Scenario } from "../_data/types";

export const dynamic = "force-dynamic";

export default async function RunsPage() {
  const [res, scenarios] = await Promise.all([stList<Run>("runs"), stList<Scenario>("scenarios")]);
  const rows = res.data.map((r) => ({
    id: r.id,
    ref: formatShortId(r.id),
    scenario: r.scenarioId ? formatShortId(r.scenarioId) : "—",
    assigned: r.result ? r.result.assigned : "—",
    unassigned: r.result ? r.result.unassigned : "—",
    status: r.status,
    createdAt: r.createdAt ?? "",
  }));
  return (
    <StListPage
      title="Allocation runs"
      subtitle="A run proposes a post for each eligible request. Open one to accept, override or lock its assignments."
      result={res}
      rows={rows}
      area="allocation runs"
      actions={
        <span style={{ display: "inline-flex", gap: 8, alignItems: "flex-start" }}>
          <Link className="btn ghost" href="/smarttransfer/runs/scenarios">
            Scenarios
          </Link>
          <NewRunButton scenarios={scenarioOptions(scenarios.data)} />
        </span>
      }
      rowHrefPrefix="/smarttransfer/runs/"
      emptyTitle="No allocation runs yet"
      emptyMessage="Create a scenario, then start a run against it."
      columns={[
        { key: "ref", label: "Run" },
        { key: "scenario", label: "Scenario", hideOnMobile: true },
        { key: "assigned", label: "Assigned" },
        { key: "unassigned", label: "Unassigned" },
        { key: "status", label: "Status", cellType: "status" },
        { key: "createdAt", label: "Started", cellType: "datetime", hideOnMobile: true },
      ]}
    />
  );
}
