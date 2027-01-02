import { getTranslations } from "next-intl/server";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Button, Card, Field, Input, LoadErrorState, PageHeader } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { formatMoney, formatPeriod, formatShortId } from "@/lib/formatters";
import { currentPeriodIst, getEmployeeLabels, getRecoveries } from "../_data/loaders";
import { PAYROLL_STAFF_ROLES, hasRole } from "../_roles";
import { RecoveriesTable, type RecoveryRow } from "./RecoveriesTable";

export const dynamic = "force-dynamic";

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export default async function AdvanceRecoveriesPage(props: { searchParams: Promise<{ period?: string }> }) {
  const t = await getTranslations("payrollGovtAdvances");
  const sp = await props.searchParams;
  const roles = getSessionRoles();
  const header = (
    <PageHeader
      title="Advance recoveries by month"
      subtitle="Instalments that fall due up to the chosen month and are ready to be deducted in payroll."
      back="/hr/payroll/govt-advances"
      backLabel={t("advancesLabel")}
    />
  );
  if (!hasRole(roles, PAYROLL_STAFF_ROLES)) {
    return (
      <>
        {header}
        <PermissionDenied module="advance recoveries" requiredRoles={PAYROLL_STAFF_ROLES} backHref="/hr/payroll/govt-advances" backLabel={t("backToAdvances")} />
      </>
    );
  }
  const period = sp.period && PERIOD_RE.test(sp.period) ? sp.period : currentPeriodIst();
  const result = await getRecoveries(period);
  const labels = result.data.length ? await getEmployeeLabels(result.data.map((r) => r.employeeId)) : {};
  const rows: RecoveryRow[] = result.data.map((r) => ({
    key: `${r.advanceId}-${r.kind}-${r.seq}`,
    advanceId: r.advanceId,
    advanceNo: r.advanceNo,
    employeeLabel: labels[r.employeeId] ?? `Employee ${formatShortId(r.employeeId)}`,
    kind: r.kind,
    duePeriod: r.duePeriod,
    remainingMinor: r.remainingMinor,
  }));
  const total = result.data.reduce((sum, r) => sum + BigInt(r.remainingMinor), 0n);

  return (
    <>
      {header}
      <Card padding>
        <form method="get" style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ minWidth: 200 }}>
            <Field label="Month">
              <Input type="month" name="period" defaultValue={period} />
            </Field>
          </div>
          <Button type="submit" variant="secondary">Show recoveries</Button>
        </form>
      </Card>
      <DataSourceBadge source={result.source} />
      {result.source === "error" ? (
        <LoadErrorState result={result} area="advance recoveries" backHref="/hr/payroll/govt-advances" backLabel={t("backToAdvances")} />
      ) : (
        <>
          <p role="status" style={{ margin: "0 0 12px" }}>
            {rows.length} instalment{rows.length === 1 ? "" : "s"} due for {formatPeriod(period)}, totalling <strong>{formatMoney(total)}</strong>.
          </p>
          <RecoveriesTable rows={rows} />
        </>
      )}
    </>
  );
}
