import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { Card, EmptyState, LoadErrorState, PageHeader } from "@/app/_components/ds";
import { getSessionRoles, getSessionUserId } from "@/lib/auth/roleGuard";
import { getCadres, getPost, getProposal } from "../../_data/loaders";
import { canWritePostRegister } from "../../_roles";
import { ProposalDetail } from "./ProposalDetail";

export const dynamic = "force-dynamic";

export default async function ProposalPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const header = (
    <PageHeader
      title="Post proposal"
      subtitle="Review the proposed change to the post register and approve or reject it."
      back="/estab/post-register?tab=proposals"
      backLabel="Post Register"
    />
  );

  const result = await getProposal(id);
  if (result.source === "error") {
    return (
      <>
        {header}
        <LoadErrorState result={result} area="this proposal" backHref="/estab/post-register?tab=proposals" backLabel="Back to proposals" />
      </>
    );
  }
  if (!result.data) {
    return (
      <>
        {header}
        <Card padding>
          <EmptyState icon="📝" title="Proposal not found" message="It may have been removed, or the link is wrong." />
        </Card>
      </>
    );
  }

  const [cadres, target] = await Promise.all([
    getCadres(),
    result.data.targetPostId ? getPost(result.data.targetPostId) : Promise.resolve(null),
  ]);

  return (
    <>
      {header}
      <DataSourceBadge source="api" />
      <ProposalDetail
        proposal={result.data}
        targetPost={target?.data ?? null}
        cadres={cadres.data}
        canWrite={canWritePostRegister(getSessionRoles())}
        currentUserId={getSessionUserId()}
      />
    </>
  );
}
