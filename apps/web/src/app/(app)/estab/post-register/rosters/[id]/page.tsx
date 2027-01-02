import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { Card, EmptyState, LoadErrorState, PageHeader } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { getCadres, getPosts, getRoster } from "../../_data/loaders";
import { canWritePostRegister } from "../../_roles";
import { RosterGrid } from "./RosterGrid";

export const dynamic = "force-dynamic";

export default async function RosterPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const header = (
    <PageHeader
      title="Reservation roster"
      subtitle="Each point carries a reservation category. Fill a point, mark a reserved vacancy as backlog, or carry a backlog forward."
      back="/estab/post-register?tab=rosters"
      backLabel="Post Register"
    />
  );
  const result = await getRoster(id);
  if (result.source === "error") {
    return (
      <>
        {header}
        <LoadErrorState result={result} area="this roster" backHref="/estab/post-register?tab=rosters" backLabel="Back to rosters" />
      </>
    );
  }
  if (!result.data) {
    return (
      <>
        {header}
        <Card padding>
          <EmptyState icon="📋" title="Roster not found" message="It may have been removed, or the link is wrong." />
        </Card>
      </>
    );
  }
  const cadreId = result.data.roster.cadreId;
  const [cadres, posts] = await Promise.all([getCadres(), getPosts({ cadreId })]);
  return (
    <>
      {header}
      <DataSourceBadge source="api" />
      <RosterGrid
        detail={result.data}
        cadre={cadres.data.find((c) => c.id === cadreId) ?? null}
        posts={posts.data.posts.filter((p) => p.status === "active")}
        canWrite={canWritePostRegister(getSessionRoles())}
      />
    </>
  );
}
