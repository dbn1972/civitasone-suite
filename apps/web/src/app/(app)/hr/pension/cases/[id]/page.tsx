import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { PageHeader } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles, getSessionUserId } from "@/lib/auth/roleGuard";
import { hasAnyRole } from "../../_data/guard";
import { getPensionCase } from "../../_data/loaders";
import { PENSION_DECIDE_ROLES, PENSION_MAKER_ROLES, PENSION_READ_ROLES } from "../../_data/roles";
import { getEmployeeLabels, getSubjectLogins, labelFor } from "../../_data/subject";
import { PensionCaseConsole } from "../PensionCaseConsole";

export const dynamic = "force-dynamic";

export default async function PensionCaseDetailPage(props: { params: Promise<{ id: string }> }) {
  const roles = getSessionRoles();
  if (!hasAnyRole(roles, PENSION_READ_ROLES)) return <PermissionDenied module="pension cases" requiredRoles={PENSION_READ_ROLES} />;
  const { id } = await props.params;
  const res = await getPensionCase(id);
  if (res.source === "error" || !res.data) {
    return (
      <>
        <PageHeader title="Pension case" back="/hr/pension/cases" backLabel="Pension cases" />
        <LoadErrorState result={res} area="this pension case" backHref="/hr/pension/cases" backLabel="Back to pension cases" />
      </>
    );
  }
  const d = res.data;
  const [labels, logins] = await Promise.all([getEmployeeLabels([d.case.employeeId]), getSubjectLogins([d.case.employeeId])]);
  const officer = labelFor(labels, d.case.employeeId);

  return (
    <>
      <PageHeader
        title={`Pension case: ${officer}`}
        subtitle="Computation, sanction and any pay-commission revision for this retirement."
        back="/hr/pension/cases"
        backLabel="Pension cases"
      />
      <DataSourceBadge source={res.source} />
      <PensionCaseConsole
        detail={d}
        officer={officer}
        subjectUserId={logins[d.case.employeeId] ?? null}
        currentUserId={getSessionUserId()}
        canMake={hasAnyRole(roles, PENSION_MAKER_ROLES)}
        canDecide={hasAnyRole(roles, PENSION_DECIDE_ROLES)}
      />
    </>
  );
}
