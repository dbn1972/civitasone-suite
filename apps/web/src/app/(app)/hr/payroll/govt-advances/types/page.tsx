import { getTranslations } from "next-intl/server";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { LoadErrorState, PageHeader } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { getAdvanceTypes } from "../_data/loaders";
import { GOVT_TYPE_ADMIN_ROLES, hasRole } from "../_roles";
import { AdvanceTypesAdmin } from "./AdvanceTypesAdmin";

export const dynamic = "force-dynamic";

export default async function AdvanceTypesPage() {
  const t = await getTranslations("payrollGovtAdvances");
  const roles = getSessionRoles();
  const header = (
    <PageHeader
      title="Advance types"
      subtitle="The limits and interest rules each kind of government advance follows."
      back="/hr/payroll/govt-advances"
      backLabel={t("advancesLabel")}
    />
  );
  if (!hasRole(roles, GOVT_TYPE_ADMIN_ROLES)) {
    return (
      <>
        {header}
        <PermissionDenied module="advance types" requiredRoles={GOVT_TYPE_ADMIN_ROLES} backHref="/hr/payroll/govt-advances" backLabel={t("backToAdvances")} />
      </>
    );
  }
  const types = await getAdvanceTypes();
  return (
    <>
      {header}
      <DataSourceBadge source={types.source} />
      {types.source === "error" ? (
        <LoadErrorState result={types} area="advance types" backHref="/hr/payroll/govt-advances" backLabel={t("backToAdvances")} />
      ) : (
        <AdvanceTypesAdmin types={types.data} />
      )}
    </>
  );
}
