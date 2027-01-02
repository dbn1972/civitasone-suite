import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { Card, LoadErrorState, PageHeader } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { getCadres, getPosts } from "../../_data/loaders";
import { ACTION_TYPES, type ActionType } from "../../_data/types";
import { canWritePostRegister } from "../../_roles";
import { ProposalForm } from "./ProposalForm";

export const dynamic = "force-dynamic";

export default async function NewProposalPage(props: { searchParams: Promise<{ targetPostId?: string; actionType?: string }> }) {
  const sp = await props.searchParams;
  const header = (
    <PageHeader
      title="Propose a post action"
      subtitle="Create, convert, upgrade, downgrade, abolish or sanction a temporary post. A different officer approves it."
      back="/estab/post-register?tab=proposals"
      backLabel="Post Register"
    />
  );

  if (!canWritePostRegister(getSessionRoles())) {
    return (
      <>
        {header}
        <PermissionDenied
          explanation="Only establishment officers can propose changes to the post register."
          backHref="/estab/post-register"
          backLabel="Back to Post Register"
        />
      </>
    );
  }

  const [cadres, posts] = await Promise.all([getCadres(), getPosts()]);
  const failed = cadres.source === "error" ? cadres : posts.source === "error" ? posts : null;
  const actionType: ActionType = (ACTION_TYPES as readonly string[]).includes(sp.actionType ?? "") ? (sp.actionType as ActionType) : "create";

  return (
    <>
      {header}
      {failed ? (
        <Card padding>
          <DataSourceBadge source="error" />
          <LoadErrorState result={failed} area="cadres and posts" backHref="/estab/post-register" backLabel="Back to Post Register" />
        </Card>
      ) : (
        <ProposalForm
          cadres={cadres.data}
          posts={posts.data.posts}
          initialActionType={actionType}
          {...(sp.targetPostId ? { initialTargetPostId: sp.targetPostId } : {})}
        />
      )}
    </>
  );
}
