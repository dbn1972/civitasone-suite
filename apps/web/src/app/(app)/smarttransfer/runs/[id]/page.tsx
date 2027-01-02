import { notFound } from "next/navigation";
import { Card, DetailList, LoadErrorState, PageHeader, StatusPill } from "@/app/_components/ds";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { formatShortId } from "@/lib/formatters";
import { GenerateOrderButton } from "../../_components/RecordForms";
import { AssignmentsTable } from "../../_components/RunForms";
import { StDetailError } from "../../_components/StDetailError";
import { fmtDateTime } from "../../_data/format";
import { stList, stOne } from "../../_data/loaders";
import type { Assignment, Run } from "../../_data/types";

export const dynamic = "force-dynamic";

export default async function RunDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [res, asg] = await Promise.all([stOne<Run>("runs", id), stList<Assignment>("assignments", { runId: id })]);
  if (res.status === 404) notFound();
  if (res.source === "error" || !res.data) {
    return <StDetailError title="Allocation run" area="allocation run" result={res} back="/smarttransfer/runs" backLabel="Allocation runs" />;
  }
  const r = res.data;
  return (
    <>
      <PageHeader title={`Allocation run ${formatShortId(r.id)}`} subtitle="The proposed assignments of this run." back="/smarttransfer/runs" backLabel="Allocation runs" />
      <Card title="Run" padding>
        <DetailList
          ariaLabel="Run details"
          items={[
            { label: "Status", value: <StatusPill status={r.status} /> },
            { label: "Started", value: fmtDateTime(r.createdAt) },
            { label: "Scenario", value: r.scenarioId ? formatShortId(r.scenarioId) : "", mono: true },
            { label: "Seed", value: r.seed === null ? "" : String(r.seed) },
            { label: "Assigned", value: r.result ? String(r.result.assigned) : "" },
            { label: "Unassigned", value: r.result ? String(r.result.unassigned) : "" },
            { label: "Result fingerprint", value: r.result?.outputHash ? r.result.outputHash.slice(0, 16) : "", mono: true },
            { label: "Problem", value: r.errorCode ? "The solver could not finish this run. Start it again." : "" },
          ]}
        />
      </Card>
      <Card title="Assignments" padding>
        {asg.source === "error" ? (
          <>
            <DataSourceBadge source="error" />
            <LoadErrorState result={asg} area="assignments" backHref="/smarttransfer/runs" backLabel="Allocation runs" />
          </>
        ) : (
          <>
            <AssignmentsTable assignments={asg.data} />
            <div style={{ marginTop: 12 }}>
              <GenerateOrderButton label="Generate order for an assignment" />
            </div>
          </>
        )}
      </Card>
    </>
  );
}
