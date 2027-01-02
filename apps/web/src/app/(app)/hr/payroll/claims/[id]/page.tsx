import { getTranslations } from "next-intl/server";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Card, DetailList, EmptyState, LoadErrorState, PageHeader, StatusPill } from "@/app/_components/ds";
import { getMyProfile } from "@/app/_data/loaders";
import { getSessionRoles, getSessionUserId } from "@/lib/auth/roleGuard";
import { formatIndianDate, formatMoney, formatPeriod } from "@/lib/formatters";
import { getEmployeeLabels } from "../../govt-advances/_data/loaders";
import { CLAIM_STATUS_LABEL, CLAIM_STATUS_TONE } from "../../govt-advances/_data/labels";
import { GOVT_DECIDER_ROLES, GOVT_READ_ROLES, hasRole } from "../../govt-advances/_roles";
import { getClaim } from "../_data/loaders";
import { claimDetailItems } from "../_data/details";
import { CLAIM_TYPE_LABEL } from "../_data/labels";
import { LinesTable } from "../new/EntitlementPreview";
import { ClaimActions } from "./ClaimActions";

export const dynamic = "force-dynamic";

export default async function ClaimDetailPage(props: { params: Promise<{ id: string }> }) {
  const t = await getTranslations("payrollClaims");
  const { id } = await props.params;
  const roles = getSessionRoles();
  const back = { back: "/hr/payroll/claims", backLabel: t("claimsLabel") };
  if (!hasRole(roles, GOVT_READ_ROLES)) {
    return (
      <>
        <PageHeader title="Claim" {...back} />
        <PermissionDenied module="employee claims" requiredRoles={GOVT_READ_ROLES} backHref={back.back} backLabel={t("backToClaims")} />
      </>
    );
  }
  const claim = await getClaim(id);
  if (claim.source === "error" || !claim.data) {
    return (
      <>
        <PageHeader title="Claim" {...back} />
        {claim.status === 404 ? (
          <Card padding>
            <EmptyState icon="🧾" title="Claim not found" message="It may belong to another employee or have been removed. Go back to the list and pick another." />
          </Card>
        ) : (
          <LoadErrorState result={claim} area="this claim" backHref={back.back} backLabel={t("backToClaims")} />
        )}
      </>
    );
  }
  const c = claim.data;
  const [labels, me] = await Promise.all([getEmployeeLabels([c.employeeId]), getMyProfile()]);
  const canDecide = hasRole(roles, GOVT_DECIDER_ROLES);

  return (
    <>
      <PageHeader
        title={c.claimNo ? `Claim ${c.claimNo}` : "Claim"}
        subtitle={`${labels[c.employeeId] ?? "Employee"} · ${CLAIM_TYPE_LABEL[c.claimType]}`}
        {...back}
        actions={<StatusPill status={c.status} label={CLAIM_STATUS_LABEL[c.status] ?? c.status} variant={CLAIM_STATUS_TONE[c.status] ?? "info"} />}
      />
      <DataSourceBadge source={claim.source} />
      <Card title="Claim" padding>
        <DetailList
          ariaLabel="Claim details"
          items={[
            { label: "Employee", value: labels[c.employeeId] ?? "—" },
            { label: "Pay level", value: c.payLevel ?? "—" },
            ...claimDetailItems(c),
            { label: "Submitted on", value: formatIndianDate(c.createdAt) },
          ]}
        />
      </Card>
      <Card title="Entitlement" padding>
        <DetailList
          ariaLabel="Entitlement summary"
          items={[
            { label: "Amount claimed", value: formatMoney(c.claimedMinor) },
            { label: "Entitlement", value: formatMoney(c.entitlementMinor) },
            { label: "Approved", value: c.approvedMinor === null ? "Not yet approved" : formatMoney(c.approvedMinor) },
            c.sanctionedAt ? { label: "Sanctioned on", value: formatIndianDate(c.sanctionedAt) } : null,
            c.paymentPeriod ? { label: "Payment month", value: formatPeriod(c.paymentPeriod) } : null,
          ]}
        />
        <div style={{ marginTop: 12 }}>
          <LinesTable lines={c.breakdown} caption="Entitlement breakdown" />
        </div>
      </Card>
      {canDecide && <ClaimActions claim={c} currentUserId={getSessionUserId()} myEmployeeId={me.data?.id ?? null} />}
    </>
  );
}
