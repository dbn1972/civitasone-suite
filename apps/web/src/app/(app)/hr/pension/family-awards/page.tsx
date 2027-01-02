import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { PageHeader } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles, getSessionUserId } from "@/lib/auth/roleGuard";
import { hasAnyRole } from "../_data/guard";
import { getFamilyAwards } from "../_data/loaders";
import { PENSION_DECIDE_ROLES, PENSION_MAKER_ROLES, PENSION_READ_ROLES } from "../_data/roles";
import { getEmployeeLabels, getSubjectLogins } from "../_data/subject";
import { FamilyAwardsConsole } from "./FamilyAwardsConsole";

export const dynamic = "force-dynamic";

export default async function FamilyAwardsPage() {
  const roles = getSessionRoles();
  if (!hasAnyRole(roles, PENSION_READ_ROLES)) return <PermissionDenied module="family pension awards" requiredRoles={PENSION_READ_ROLES} />;
  const awards = await getFamilyAwards();
  const ids = awards.data.map((a) => a.employeeId);
  const [labels, logins] = await Promise.all([
    getEmployeeLabels(ids),
    getSubjectLogins(awards.data.filter((a) => a.status === "pending").map((a) => a.employeeId)),
  ]);

  return (
    <>
      <PageHeader
        title="Family pension awards"
        subtitle="Family pension after an officer's death: enhanced rate for up to seven years or until the deceased would have reached 67, then the normal rate."
        back="/hr/pension"
        backLabel="Pension"
      />
      {awards.source === "error" ? (
        <LoadErrorState result={awards} area="family pension awards" backHref="/hr/pension" backLabel="Back to pension" />
      ) : (
        <>
          <DataSourceBadge source={awards.source} />
          <FamilyAwardsConsole
            awards={awards.data}
            labels={labels}
            subjectLogins={logins}
            currentUserId={getSessionUserId()}
            canMake={hasAnyRole(roles, PENSION_MAKER_ROLES)}
            canDecide={hasAnyRole(roles, PENSION_DECIDE_ROLES)}
          />
        </>
      )}
    </>
  );
}
