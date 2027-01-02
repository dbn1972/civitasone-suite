import { getTranslations } from "next-intl/server";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { PageHeader } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { hasAnyRole } from "../../../pension/_data/guard";
import { DPC_MAKER_ROLES } from "../_data/roles";
import { getDepartmentOptions, getDesignationOptions } from "../_data/loaders";
import { NewDpcCaseForm } from "../NewDpcCaseForm";

export const dynamic = "force-dynamic";

export default async function NewDpcCasePage() {
  const t = await getTranslations("dpc");
  if (!hasAnyRole(getSessionRoles(), DPC_MAKER_ROLES)) return <PermissionDenied module={t("caseNew.permModule")} requiredRoles={DPC_MAKER_ROLES} />;
  const [desigs, depts] = await Promise.all([getDesignationOptions(), getDepartmentOptions()]);
  return (
    <>
      <PageHeader
        title={t("caseNew.title")}
        subtitle={t("caseNew.subtitle")}
        back="/hr/dpc/cases"
        backLabel={t("caseNew.backLabel")}
      />
      {desigs.source === "error" ? (
        <LoadErrorState result={desigs} area={t("caseNew.gradesArea")} backHref="/hr/dpc/cases" backLabel={t("caseNew.backToCases")} />
      ) : (
        <NewDpcCaseForm designations={desigs.data} departments={depts.source === "error" ? [] : depts.data} />
      )}
    </>
  );
}
