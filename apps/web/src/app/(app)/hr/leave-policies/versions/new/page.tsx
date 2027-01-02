import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { PageHeader } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { hasAnyRole } from "../../../pension/_data/guard";
import { VERSION_PROPOSE_ROLES } from "../_data/roles";
import { getPolicyVersions } from "../_data/loaders";
import { ProposeVersionForm } from "../ProposeVersionForm";

export const dynamic = "force-dynamic";

export default async function ProposeLeavePolicyVersionPage(props: { searchParams?: Promise<{ leaveTypeCode?: string }> }) {
  if (!hasAnyRole(getSessionRoles(), VERSION_PROPOSE_ROLES)) {
    return <PermissionDenied module="proposing a leave policy version" requiredRoles={VERSION_PROPOSE_ROLES} />;
  }
  const sp = (await props.searchParams) ?? {};
  const result = await getPolicyVersions();
  const latestByCode: Record<string, string> = {};
  for (const v of result.data) {
    if (v.status === "rejected") continue;
    if (!latestByCode[v.leaveTypeCode] || v.effectiveFrom > latestByCode[v.leaveTypeCode]!) latestByCode[v.leaveTypeCode] = v.effectiveFrom;
  }
  const codes = Object.keys(latestByCode).sort();

  return (
    <>
      <PageHeader
        title="Propose a leave policy version"
        subtitle="A new version never edits an old one. It waits for approval by a different administrator and applies only from its effective date."
        back="/hr/leave-policies/versions"
        backLabel="Policy versions"
      />
      {result.source === "error" ? (
        <LoadErrorState result={result} area="leave types" backHref="/hr/leave-policies/versions" backLabel="Back to policy versions" />
      ) : (
        <>
          <DataSourceBadge source={result.source} />
          <ProposeVersionForm codes={codes} latestByCode={latestByCode} initialCode={(sp.leaveTypeCode ?? "").toUpperCase()} />
        </>
      )}
    </>
  );
}
