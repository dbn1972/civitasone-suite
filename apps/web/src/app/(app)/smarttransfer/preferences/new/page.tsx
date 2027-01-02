import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PageHeader } from "@/app/_components/ds";
import { PreferenceForm } from "../../_components/PreferenceForms";
import { stList } from "../../_data/loaders";
import { requestOptions } from "../../_data/options";
import type { TransferRequest } from "../../_data/types";

export const dynamic = "force-dynamic";

export default async function NewPreferencePage() {
  const res = await stList<TransferRequest>("requests");
  return (
    <>
      <PageHeader title="Submit post preferences" subtitle="List the posts in order of preference, most wanted first. The order you give is the rank." back="/smarttransfer/preferences" backLabel="Post preferences" />
      {res.source === "error" && <DataSourceBadge source="error" message="The list of requests couldn't be loaded, so none can be chosen yet. Refresh the page to try again." />}
      <PreferenceForm requests={requestOptions(res.data)} />
    </>
  );
}
