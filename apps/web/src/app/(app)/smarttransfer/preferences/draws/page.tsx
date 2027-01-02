import { formatShortId } from "@/lib/formatters";
import { NewDrawButton } from "../../_components/PreferenceForms";
import { StListPage } from "../../_components/StListPage";
import { stList } from "../../_data/loaders";
import { cycleOptions } from "../../_data/options";
import type { Cycle, Draw } from "../../_data/types";

export const dynamic = "force-dynamic";

export default async function DrawsPage() {
  const [res, cycles] = await Promise.all([stList<Draw>("draws"), stList<Cycle>("cycles")]);
  const rows = res.data.map((d) => ({
    id: d.id,
    ref: formatShortId(d.id),
    post: formatShortId(d.postId),
    vacancies: d.vacancies,
    candidates: d.candidates?.length ?? 0,
    winners: d.winners?.length ?? 0,
    seed: d.seed,
    status: d.status,
    resultHash: d.resultHash ? d.resultHash.slice(0, 12) : "—",
  }));
  return (
    <StListPage
      title="Draws"
      subtitle="A draw picks winners for an over-subscribed post. It is seeded, so the same seed always gives the same result."
      result={res}
      rows={rows}
      area="draws"
      actions={<NewDrawButton cycles={cycleOptions(cycles.data)} />}
      back="/smarttransfer/preferences"
      backLabel="Post preferences"
      emptyTitle="No draws yet"
      emptyMessage="Run a draw when more employees rank a post than it has vacancies."
      columns={[
        { key: "ref", label: "Draw" },
        { key: "post", label: "Post" },
        { key: "vacancies", label: "Vacancies" },
        { key: "candidates", label: "Candidates", hideOnMobile: true },
        { key: "winners", label: "Winners" },
        { key: "seed", label: "Seed", hideOnMobile: true },
        { key: "resultHash", label: "Result fingerprint", hideOnMobile: true },
        { key: "status", label: "Status", cellType: "status" },
      ]}
    />
  );
}
