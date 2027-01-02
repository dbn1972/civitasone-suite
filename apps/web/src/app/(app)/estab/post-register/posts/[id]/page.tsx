import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { Card, EmptyState, LoadErrorState, PageHeader } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { getCadres, getPost } from "../../_data/loaders";
import { canWritePostRegister } from "../../_roles";
import { PostDetail } from "./PostDetail";

export const dynamic = "force-dynamic";

export default async function PostPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const header = (
    <PageHeader
      title="Sanctioned post"
      subtitle="One sanction line: its details, filled count and annual cost."
      back="/estab/post-register"
      backLabel="Post Register"
    />
  );
  const result = await getPost(id);
  if (result.source === "error") {
    return (
      <>
        {header}
        <LoadErrorState result={result} area="this post" backHref="/estab/post-register" backLabel="Back to Post Register" />
      </>
    );
  }
  if (!result.data) {
    return (
      <>
        {header}
        <Card padding>
          <EmptyState icon="🗂️" title="Post not found" message="It may have been removed, or the link is wrong." />
        </Card>
      </>
    );
  }
  const cadres = await getCadres();
  const cadre = cadres.data.find((c) => c.id === result.data!.cadreId) ?? null;
  return (
    <>
      {header}
      <DataSourceBadge source="api" />
      <PostDetail post={result.data} cadre={cadre} canWrite={canWritePostRegister(getSessionRoles())} />
    </>
  );
}
