import { getTranslations } from "next-intl/server";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { PageHeader } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles, getSessionUserId } from "@/lib/auth/roleGuard";
import { getEmployeeLabels, getSubjectLogins } from "../../../pension/_data/subject";
import { hasAnyRole } from "../../../pension/_data/guard";
import { DPC_DECIDE_ROLES, DPC_MAKER_ROLES, DPC_READ_ROLES } from "../_data/roles";
import { getDepartmentOptions, getDesignationOptions, getDpcCase, nameMap } from "../_data/loaders";
import { DpcCaseConsole } from "../DpcCaseConsole";

export const dynamic = "force-dynamic";

export default async function DpcCaseDetailPage(props: { params: Promise<{ id: string }> }) {
  const t = await getTranslations("dpc");
  const roles = getSessionRoles();
  if (!hasAnyRole(roles, DPC_READ_ROLES)) return <PermissionDenied module={t("caseDetail.permModule")} requiredRoles={DPC_READ_ROLES} />;
  const { id } = await props.params;
  const [detail, desigs, depts] = await Promise.all([getDpcCase(id), getDesignationOptions(), getDepartmentOptions()]);

  if (detail.source === "error" || !detail.data) {
    return (
      <>
        <PageHeader title={t("caseDetail.errorTitle")} back="/hr/dpc/cases" backLabel={t("caseDetail.backLabel")} />
        <LoadErrorState result={detail} area={t("caseDetail.thisCaseArea")} backHref="/hr/dpc/cases" backLabel={t("caseDetail.backToCases")} />
      </>
    );
  }
  const d = detail.data;
  const ids = [...d.candidates.map((c) => c.employeeId), ...d.orders.map((o) => o.employeeId)];
  const [labels, subjectLogins] = await Promise.all([
    getEmployeeLabels(ids),
    getSubjectLogins(d.orders.filter((o) => o.status === "proposed").map((o) => o.employeeId)),
  ]);

  return (
    <>
      <PageHeader
        title={t("caseDetail.title", { year: d.case.vacancyYear })}
        subtitle={t("caseDetail.subtitle")}
        back="/hr/dpc/cases"
        backLabel={t("caseDetail.backLabel")}
      />
      <DataSourceBadge source={detail.source} />
      <DpcCaseConsole
        detail={d}
        labels={labels}
        gradeNames={nameMap(desigs.data)}
        deptNames={nameMap(depts.data)}
        subjectLogins={subjectLogins}
        currentUserId={getSessionUserId()}
        canMake={hasAnyRole(roles, DPC_MAKER_ROLES)}
        canDecide={hasAnyRole(roles, DPC_DECIDE_ROLES)}
      />
    </>
  );
}
