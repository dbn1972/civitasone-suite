import { notFound } from "next/navigation";
import { Card, DetailList, PageHeader, StatusPill } from "@/app/_components/ds";
import { OpenCycleButton } from "../../_components/CycleForms";
import { StDetailError } from "../../_components/StDetailError";
import { fmtDateTime } from "../../_data/format";
import { stOne } from "../../_data/loaders";
import type { Cycle } from "../../_data/types";

export const dynamic = "force-dynamic";

export default async function CycleDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const res = await stOne<Cycle>("cycles", id);
  if (res.status === 404) notFound();
  if (res.source === "error" || !res.data) {
    return <StDetailError title="Transfer cycle" area="transfer cycle" result={res} back="/smarttransfer/cycles" backLabel="Transfer cycles" />;
  }
  const c = res.data;
  return (
    <>
      <PageHeader title={c.name} subtitle="A transfer cycle and its calendar." back="/smarttransfer/cycles" backLabel="Transfer cycles" />
      <Card title="Cycle" padding>
        <DetailList
          ariaLabel="Cycle details"
          items={[
            { label: "Status", value: <StatusPill status={c.status} /> },
            { label: "Opens", value: fmtDateTime(c.calendar?.opensAt) },
            { label: "Freezes", value: fmtDateTime(c.calendar?.freezesAt) },
            { label: "Closes", value: fmtDateTime(c.calendar?.closesAt) },
          ]}
        />
      </Card>
      <Card title="Actions" padding>
        <OpenCycleButton cycleId={c.id} status={c.status} />
      </Card>
    </>
  );
}
