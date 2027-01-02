import { getTranslations } from "next-intl/server";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { LoadErrorState, PageHeader } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { GOVT_TYPE_ADMIN_ROLES, hasRole } from "../../govt-advances/_roles";
import { getClaimRules } from "../_data/loaders";
import { ClaimRulesAdmin } from "./ClaimRulesAdmin";

export const dynamic = "force-dynamic";

export default async function ClaimRulesPage() {
  const t = await getTranslations("payrollClaims");
  const roles = getSessionRoles();
  const header = (
    <PageHeader
      title="Claim entitlement rules"
      subtitle="The limits each claim is checked against, set by pay level (7th CPC levels 1 to 18)."
      back="/hr/payroll/claims"
      backLabel={t("claimsLabel")}
    />
  );
  if (!hasRole(roles, GOVT_TYPE_ADMIN_ROLES)) {
    return (
      <>
        {header}
        <PermissionDenied module="claim entitlement rules" requiredRoles={GOVT_TYPE_ADMIN_ROLES} backHref="/hr/payroll/claims" backLabel={t("backToClaims")} />
      </>
    );
  }
  const rules = await getClaimRules();
  return (
    <>
      {header}
      <DataSourceBadge source={rules.source} />
      {rules.source === "error" ? (
        <LoadErrorState result={rules} area="claim entitlement rules" backHref="/hr/payroll/claims" backLabel={t("backToClaims")} />
      ) : (
        <ClaimRulesAdmin rules={rules.data} />
      )}
    </>
  );
}
