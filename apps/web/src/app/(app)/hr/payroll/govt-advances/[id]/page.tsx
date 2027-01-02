import { getTranslations } from "next-intl/server";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Card, DetailList, EmptyState, LoadErrorState, PageHeader, StatusPill } from "@/app/_components/ds";
import { getMyProfile } from "@/app/_data/loaders";
import { getSessionRoles, getSessionUserId } from "@/lib/auth/roleGuard";
import { formatIndianDate, formatMoney, formatPeriod } from "@/lib/formatters";
import { getAdvance, getAdvanceSchedule, getAdvanceTypes, getEmployeeLabels, getForeclosureQuote } from "../_data/loaders";
import { ADVANCE_STATUS_LABEL, ADVANCE_STATUS_TONE, bpsToPercentText } from "../_data/labels";
import { GOVT_DECIDER_ROLES, GOVT_READ_ROLES, hasRole } from "../_roles";
import { AdvanceActions } from "./AdvanceActions";
import { ScheduleTable } from "./ScheduleTable";

export const dynamic = "force-dynamic";

export default async function AdvanceDetailPage(props: { params: Promise<{ id: string }> }) {
  const t = await getTranslations("payrollGovtAdvances");
  const { id } = await props.params;
  const roles = getSessionRoles();
  if (!hasRole(roles, GOVT_READ_ROLES)) {
    return (
      <>
        <PageHeader title="Government advance" back="/hr/payroll/govt-advances" backLabel={t("advancesLabel")} />
        <PermissionDenied module="government advances" requiredRoles={GOVT_READ_ROLES} backHref="/hr/payroll/govt-advances" backLabel={t("backToAdvances")} />
      </>
    );
  }
  const advance = await getAdvance(id);
  const back = { back: "/hr/payroll/govt-advances", backLabel: t("advancesLabel") };
  if (advance.source === "error" || !advance.data) {
    return (
      <>
        <PageHeader title="Government advance" {...back} />
        {advance.status === 404 ? (
          <Card padding>
            <EmptyState icon="💼" title="Advance not found" message="It may belong to another employee or have been removed. Go back to the list and pick another." />
          </Card>
        ) : (
          <LoadErrorState result={advance} area="this advance" backHref={back.back} backLabel={t("backToAdvances")} />
        )}
      </>
    );
  }
  const a = advance.data;
  const [schedule, types, quote, labels, me] = await Promise.all([
    getAdvanceSchedule(id),
    getAdvanceTypes(),
    a.status === "disbursed" ? getForeclosureQuote(id) : Promise.resolve(null),
    getEmployeeLabels([a.employeeId]),
    getMyProfile(),
  ]);
  const type = types.data.find((t) => t.code === a.typeCode);
  const canDecide = hasRole(roles, GOVT_DECIDER_ROLES);

  return (
    <>
      <PageHeader
        title={a.advanceNo ? `Advance ${a.advanceNo}` : "Government advance"}
        subtitle={`${labels[a.employeeId] ?? "Employee"} · ${type?.name ?? a.typeCode}`}
        {...back}
        actions={<StatusPill status={a.status} label={ADVANCE_STATUS_LABEL[a.status] ?? a.status} variant={ADVANCE_STATUS_TONE[a.status] ?? "info"} />}
      />
      <DataSourceBadge source={schedule.source === "error" ? "error" : "api"} />
      <Card title="Summary" padding>
        <DetailList
          ariaLabel="Advance summary"
          items={[
            { label: "Employee", value: labels[a.employeeId] ?? "—" },
            { label: "Advance type", value: type?.name ?? a.typeCode },
            { label: "Amount requested", value: formatMoney(a.requestedMinor) },
            { label: "Amount sanctioned", value: a.sanctionedMinor === null ? "Not yet sanctioned" : formatMoney(a.sanctionedMinor) },
            { label: "Principal instalments", value: a.principalInstalments || "—" },
            { label: "Interest", value: a.interestRateBps > 0 ? `${bpsToPercentText(a.interestRateBps)} a year${a.interestInstalments ? `, ${a.interestInstalments} instalments` : ""}` : "Interest-free" },
            { label: "Principal outstanding", value: formatMoney(a.principalOutstandingMinor) },
            { label: "Interest outstanding", value: formatMoney(a.interestOutstandingMinor) },
            { label: "Recovery starts", value: a.recoveryStartPeriod ? formatPeriod(a.recoveryStartPeriod) : "—" },
            { label: "Applied on", value: formatIndianDate(a.createdAt) },
            { label: "Sanctioned on", value: formatIndianDate(a.sanctionedAt) },
            { label: "Disbursed on", value: formatIndianDate(a.disbursedAt) },
            a.closedAt ? { label: "Closed on", value: formatIndianDate(a.closedAt) } : null,
            a.closureReason ? { label: "Closure reason", value: a.closureReason, wide: true } : null,
            a.purpose ? { label: "Purpose", value: a.purpose, wide: true } : null,
          ]}
        />
      </Card>

      {quote?.data && (
        <Card title="Foreclosure quote" padding>
          <DetailList
            ariaLabel="Foreclosure quote"
            items={[
              { label: "Principal due", value: formatMoney(quote.data.principalMinor) },
              { label: "Interest due", value: formatMoney(quote.data.interestMinor) },
              { label: "Total to close today", value: formatMoney(quote.data.totalMinor) },
            ]}
          />
        </Card>
      )}

      {canDecide && (
        <AdvanceActions
          advance={a}
          quoteTotalMinor={quote?.data?.totalMinor ?? null}
          currentUserId={getSessionUserId()}
          myEmployeeId={me.data?.id ?? null}
        />
      )}

      <Card title="Recovery schedule" padding>
        {schedule.source === "error" ? (
          <LoadErrorState result={schedule} area="the recovery schedule" />
        ) : (
          <ScheduleTable rows={schedule.data} />
        )}
      </Card>
    </>
  );
}
