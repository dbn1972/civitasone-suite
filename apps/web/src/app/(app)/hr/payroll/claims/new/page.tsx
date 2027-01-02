import { getTranslations } from "next-intl/server";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Alert, Card, PageHeader } from "@/app/_components/ds";
import { getMyProfile } from "@/app/_data/loaders";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { GOVT_WRITE_ROLES, PAYROLL_STAFF_ROLES, hasRole } from "../../govt-advances/_roles";
import { ClaimForm } from "./ClaimForm";

export const dynamic = "force-dynamic";

export default async function NewClaimPage() {
  const t = await getTranslations("payrollClaims");
  const roles = getSessionRoles();
  const header = (
    <PageHeader
      title="New claim"
      subtitle="Pick the kind of claim and fill in the details. The entitlement preview updates as you type."
      back="/hr/payroll/claims"
      backLabel={t("claimsLabel")}
    />
  );
  if (!hasRole(roles, GOVT_WRITE_ROLES)) {
    return (
      <>
        {header}
        <PermissionDenied module="employee claims" requiredRoles={GOVT_WRITE_ROLES} backHref="/hr/payroll/claims" backLabel={t("backToClaims")} />
      </>
    );
  }
  const staff = hasRole(roles, PAYROLL_STAFF_ROLES);
  const me = staff ? null : await getMyProfile();
  const self = me?.data ? { id: me.data.id, label: me.data.employeeNo ? `${me.data.name} (${me.data.employeeNo})` : me.data.name } : null;
  return (
    <>
      {header}
      {!staff && !self ? (
        <Card padding>
          <Alert variant="warning" title="No employee record is linked to your login">
            Ask HR to link your login to your employee record, then come back to submit a claim.
          </Alert>
        </Card>
      ) : (
        <ClaimForm selfEmployee={staff ? null : self} />
      )}
    </>
  );
}
