import Link from "next/link";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { LoadErrorState, PageHeader } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { todayIST } from "@/lib/formatters";
import { getCadres, getPosts, getProposals, getReport, getRosters } from "./_data/loaders";
import { isTabSlug, type TabSlug } from "./_data/nav";
import type { GroupBy, ReportKind } from "./_data/types";
import { canWritePostRegister } from "./_roles";
import { CadresTab } from "./CadresTab";
import { PostsTab } from "./PostsTab";
import { ProposalsTab } from "./ProposalsTab";
import { RegisterTabs } from "./RegisterTabs";
import { ReportsTab } from "./ReportsTab";
import { RostersTab } from "./RostersTab";

export const dynamic = "force-dynamic";

interface SearchParams {
  tab?: string;
  cadreId?: string;
  status?: string;
  report?: string;
  asOf?: string;
  groupBy?: string;
}

const REPORT_KINDS: ReportKind[] = ["strength", "vacancies", "budget"];
const GROUPS: GroupBy[] = ["cadre", "grade", "office", "unit"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PostRegisterPage(props: { searchParams: Promise<SearchParams> }) {
  const sp = await props.searchParams;
  const tab: TabSlug = isTabSlug(sp.tab) ? sp.tab : "posts";
  const canWrite = canWritePostRegister(getSessionRoles());

  const cadresResult = await getCadres();
  const cadres = cadresResult.data;

  return (
    <>
      <PageHeader
        title="Post Register"
        subtitle="Sanctioned posts, proposals to change them, strength and vacancy reports, and reservation rosters."
        back="/estab"
        backLabel="Establishment"
        actions={
          canWrite ? (
            <Link className="btn primary" href="/estab/post-register/proposals/new">
              Propose a post action
            </Link>
          ) : undefined
        }
      />
      <RegisterTabs active={tab}>
        {await renderTab(tab, sp, cadres, cadresResult, canWrite)}
      </RegisterTabs>
    </>
  );
}

type CadresResult = Awaited<ReturnType<typeof getCadres>>;

async function renderTab(tab: TabSlug, sp: SearchParams, cadres: CadresResult["data"], cadresResult: CadresResult, canWrite: boolean) {
  switch (tab) {
    case "posts": {
      const cadreId = sp.cadreId && UUID.test(sp.cadreId) ? sp.cadreId : "";
      const r = await getPosts(cadreId ? { cadreId } : {});
      if (r.source === "error") return <LoadErrorState result={r} area="sanctioned posts" backHref="/estab" backLabel="Back to Establishment" />;
      return (
        <>
          <DataSourceBadge source="api" />
          <PostsTab page={r.data} cadres={cadres} cadreId={cadreId} />
        </>
      );
    }
    case "proposals": {
      const status = sp.status === "pending" || sp.status === "approved" || sp.status === "rejected" ? sp.status : "";
      const r = await getProposals(status || undefined);
      if (r.source === "error") return <LoadErrorState result={r} area="post proposals" backHref="/estab" backLabel="Back to Establishment" />;
      return (
        <>
          <DataSourceBadge source="api" />
          <ProposalsTab proposals={r.data} status={status} />
        </>
      );
    }
    case "reports": {
      const kind: ReportKind = REPORT_KINDS.includes(sp.report as ReportKind) ? (sp.report as ReportKind) : "strength";
      const groupBy: GroupBy = GROUPS.includes(sp.groupBy as GroupBy) ? (sp.groupBy as GroupBy) : "cadre";
      const asOf = sp.asOf && /^\d{4}-\d{2}-\d{2}$/.test(sp.asOf) ? sp.asOf : todayIST();
      const r = await getReport(kind, asOf, groupBy);
      if (r.source === "error") return <LoadErrorState result={r} area="the post register report" backHref="/estab" backLabel="Back to Establishment" />;
      return (
        <>
          <DataSourceBadge source="api" />
          <ReportsTab kind={kind} asOf={asOf} groupBy={groupBy} report={r.data} />
        </>
      );
    }
    case "rosters": {
      const r = await getRosters();
      if (r.source === "error") return <LoadErrorState result={r} area="reservation rosters" backHref="/estab" backLabel="Back to Establishment" />;
      return (
        <>
          <DataSourceBadge source="api" />
          <RostersTab rosters={r.data} cadres={cadres} canWrite={canWrite} />
        </>
      );
    }
    case "cadres":
      if (cadresResult.source === "error") return <LoadErrorState result={cadresResult} area="cadres" backHref="/estab" backLabel="Back to Establishment" />;
      return (
        <>
          <DataSourceBadge source="api" />
          <CadresTab cadres={cadres} canWrite={canWrite} />
        </>
      );
  }
}
