import { formatShortId } from "@/lib/formatters";
import { NewScenarioButton } from "../../_components/RunForms";
import { StListPage } from "../../_components/StListPage";
import { stList } from "../../_data/loaders";
import { cycleOptions } from "../../_data/options";
import type { Cycle, Scenario } from "../../_data/types";

export const dynamic = "force-dynamic";

export default async function ScenariosPage() {
  const [res, cycles] = await Promise.all([stList<Scenario>("scenarios"), stList<Cycle>("cycles")]);
  const rows = res.data.map((s) => {
    const cap = s.params?.capacity ?? {};
    return {
      id: s.id,
      name: s.name,
      ref: formatShortId(s.id),
      cycle: formatShortId(s.cycleId),
      posts: Object.keys(cap).length,
      vacancies: Object.values(cap).reduce((a, b) => a + b, 0),
      status: s.status,
    };
  });
  return (
    <StListPage
      title="Scenarios"
      subtitle="A scenario fixes the vacancies per post that a run solves against."
      result={res}
      rows={rows}
      area="scenarios"
      actions={<NewScenarioButton cycles={cycleOptions(cycles.data)} />}
      back="/smarttransfer/runs"
      backLabel="Allocation runs"
      emptyTitle="No scenarios yet"
      emptyMessage="Create a scenario to say how many vacancies each post has."
      columns={[
        { key: "name", label: "Scenario" },
        { key: "ref", label: "Ref", hideOnMobile: true },
        { key: "cycle", label: "Cycle", hideOnMobile: true },
        { key: "posts", label: "Posts" },
        { key: "vacancies", label: "Vacancies" },
        { key: "status", label: "Status", cellType: "status" },
      ]}
    />
  );
}
