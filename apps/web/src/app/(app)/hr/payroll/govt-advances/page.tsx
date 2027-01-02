import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Button, Card, Field, LoadErrorState, PageHeader, Select } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { formatShortId } from "@/lib/formatters";
import { getAdvanceTypes, getAdvances, getEmployeeLabels } from "./_data/loaders";
import { ADVANCE_STATUS_LABEL } from "./_data/labels";
import { ADVANCE_STATUSES } from "./_data/types";
import { GOVT_READ_ROLES, GOVT_WRITE_ROLES, GOVT_TYPE_ADMIN_ROLES, PAYROLL_STAFF_ROLES, hasRole } from "./_roles";
import { AdvancesTable, type AdvanceListRow } from "./AdvancesTable";

export const dynamic = "force-dynamic";

export default async function GovtAdvancesPage(props: { searchParams: Promise<{ status?: string; empId?: string }> }) {
  const tC = await getTranslations("payrollCommon");
  const sp = await props.searchParams;
  const roles = getSessionRoles();
  if (!hasRole(roles, GOVT_READ_ROLES)) {
    return (
      <>
        <PageHeader title="Government advances" back="/hr/payroll" backLabel={tC("backToPayroll")} />
        <PermissionDenied module="government advances" requiredRoles={GOVT_READ_ROLES} backHref="/hr/payroll" backLabel={tC("backToPayroll")} />
      </>
    );
  }
  const status = ADVANCE_STATUSES.find((s) => s === sp.status);
  const [advances, types] = await Promise.all([
    getAdvances({ ...(status ? { status } : {}), ...(sp.empId ? { empId: sp.empId } : {}) }),
    getAdvanceTypes(),
  ]);
  const labels = advances.data.length ? await getEmployeeLabels(advances.data.map((a) => a.employeeId)) : {};
  const typeName = new Map(types.data.map((t) => [t.code, t.name]));
  const selfOnly = !hasRole(roles, PAYROLL_STAFF_ROLES) && !roles.includes("hr_admin");
  const rows: AdvanceListRow[] = advances.data.map((a) => ({
    id: a.id,
    advanceNo: a.advanceNo,
    employeeLabel: labels[a.employeeId] ?? (selfOnly ? "You" : `Employee ${formatShortId(a.employeeId)}`),
    typeName: typeName.get(a.typeCode) ?? a.typeCode,
    requestedMinor: a.requestedMinor,
    sanctionedMinor: a.sanctionedMinor,
    status: a.status,
    createdAt: a.createdAt,
  }));
  const canApply = hasRole(roles, GOVT_WRITE_ROLES);

  return (
    <>
      <PageHeader
        title="Government advances"
        subtitle="Advances against pay (house building, vehicle, festival and similar) with sanction, disbursement and recovery."
        back="/hr/payroll"
        backLabel={tC("backToPayroll")}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {hasRole(roles, PAYROLL_STAFF_ROLES) && (
              <Link href="/hr/payroll/govt-advances/recoveries" className="btn">Recoveries by month</Link>
            )}
            {hasRole(roles, GOVT_TYPE_ADMIN_ROLES) && (
              <Link href="/hr/payroll/govt-advances/types" className="btn">Advance types</Link>
            )}
            {canApply && <Link href="/hr/payroll/govt-advances/new" className="btn primary">New advance</Link>}
          </div>
        }
      />
      <Card padding>
        <form method="get" style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ minWidth: 220 }}>
            <Field label="Status">
              <Select name="status" defaultValue={status ?? ""}>
                <option value="">All statuses</option>
                {ADVANCE_STATUSES.map((s) => (
                  <option key={s} value={s}>{ADVANCE_STATUS_LABEL[s]}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Button type="submit" variant="secondary">Apply filter</Button>
        </form>
      </Card>
      <DataSourceBadge source={advances.source} />
      {advances.source === "error" ? (
        <LoadErrorState result={advances} area="government advances" backHref="/hr/payroll" backLabel={tC("backToPayroll")} />
      ) : (
        <AdvancesTable rows={rows} />
      )}
    </>
  );
}
