import { getTranslations } from "next-intl/server";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Alert, Card, LoadErrorState, PageHeader } from "@/app/_components/ds";
import { getMyProfile } from "@/app/_data/loaders";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { getAdvanceTypes } from "../_data/loaders";
import { GOVT_WRITE_ROLES, PAYROLL_STAFF_ROLES, hasRole } from "../_roles";
import { ApplyAdvanceForm } from "./ApplyAdvanceForm";

export const dynamic = "force-dynamic";

export default async function NewAdvancePage() {
  const t = await getTranslations("payrollGovtAdvances");
  const roles = getSessionRoles();
  const header = (
    <PageHeader
      title="New government advance"
      subtitle="Choose the advance type, the amount and the number of monthly instalments."
      back="/hr/payroll/govt-advances"
      backLabel={t("advancesLabel")}
    />
  );
  if (!hasRole(roles, GOVT_WRITE_ROLES)) {
    return (
      <>
        {header}
        <PermissionDenied module="government advances" requiredRoles={GOVT_WRITE_ROLES} backHref="/hr/payroll/govt-advances" backLabel={t("backToAdvances")} />
      </>
    );
  }
  const staff = hasRole(roles, PAYROLL_STAFF_ROLES);
  const [types, me] = await Promise.all([getAdvanceTypes(), staff ? Promise.resolve(null) : getMyProfile()]);
  const self = me?.data ? { id: me.data.id, label: me.data.employeeNo ? `${me.data.name} (${me.data.employeeNo})` : me.data.name } : null;
  return (
    <>
      {header}
      {types.source === "error" ? (
        <LoadErrorState result={types} area="advance types" backHref="/hr/payroll/govt-advances" backLabel={t("backToAdvances")} />
      ) : !staff && !self ? (
        <Card padding>
          <Alert variant="warning" title="No employee record is linked to your login">
            Ask HR to link your login to your employee record, then come back to apply.
          </Alert>
        </Card>
      ) : (
        <ApplyAdvanceForm types={types.data.filter((t) => t.active)} selfEmployee={staff ? null : self} />
      )}
    </>
  );
}
