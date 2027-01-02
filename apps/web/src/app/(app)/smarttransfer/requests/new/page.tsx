import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PageHeader } from "@/app/_components/ds";
import { RequestForm } from "../../_components/RequestForm";
import { humanize } from "../../_data/format";
import { stList } from "../../_data/loaders";
import type { Cycle } from "../../_data/types";

export const dynamic = "force-dynamic";

export default async function NewRequestPage() {
  const res = await stList<Cycle>("cycles");
  const cycles = res.data.map((c) => ({ id: c.id, label: `${c.name} (${humanize(c.status)})` }));
  return (
    <>
      <PageHeader title="New transfer request" subtitle="Record the employee's current posting and where they should move. The request is checked for eligibility after it is submitted." back="/smarttransfer/requests" backLabel="Transfer requests" />
      {res.source === "error" && <DataSourceBadge source="error" message="The list of cycles couldn't be loaded, so none can be chosen yet. Refresh the page to try again." />}
      <RequestForm cycles={cycles} />
    </>
  );
}
