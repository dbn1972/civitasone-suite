import Link from "next/link";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { PageHeader } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles, getSessionUserId } from "@/lib/auth/roleGuard";
import { hasAnyRole } from "../../pension/_data/guard";
import { VERSION_DECIDE_ROLES, VERSION_PROPOSE_ROLES, VERSION_READ_ROLES } from "./_data/roles";
import { getPolicyVersions } from "./_data/loaders";
import { VersionsConsole } from "./VersionsConsole";

export const dynamic = "force-dynamic";

export default async function LeavePolicyVersionsPage(props: { searchParams?: Promise<{ leaveTypeCode?: string }> }) {
  const roles = getSessionRoles();
  if (!hasAnyRole(roles, VERSION_READ_ROLES)) {
    return <PermissionDenied module="leave policy versions" requiredRoles={VERSION_READ_ROLES} />;
  }
  const sp = (await props.searchParams) ?? {};
  const result = await getPolicyVersions();
  const canPropose = hasAnyRole(roles, VERSION_PROPOSE_ROLES);

  return (
    <>
      <PageHeader
        title="Leave policy versions"
        subtitle="Effective-dated leave rules per leave type. The policy in force on a date is the approved version that started on or before it."
        back="/hr/leave-policies"
        backLabel="Leave policies"
        actions={
          canPropose ? (
            <Link className="btn primary" href="/hr/leave-policies/versions/new">Propose a new version</Link>
          ) : undefined
        }
      />
      {result.source === "error" ? (
        <LoadErrorState result={result} area="leave policy versions" backHref="/hr/leave-policies" backLabel="Back to leave policies" />
      ) : (
        <>
          <DataSourceBadge source={result.source} />
          <VersionsConsole
            initialVersions={result.data}
            canDecide={hasAnyRole(roles, VERSION_DECIDE_ROLES)}
            canPropose={canPropose}
            currentUserId={getSessionUserId()}
            initialCode={(sp.leaveTypeCode ?? "").toUpperCase()}
          />
        </>
      )}
    </>
  );
}
