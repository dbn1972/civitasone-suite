import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Button, Card, Field, LoadErrorState, PageHeader, Select } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { formatShortId } from "@/lib/formatters";
import { getEmployeeLabels } from "../govt-advances/_data/loaders";
import { CLAIM_STATUS_LABEL } from "../govt-advances/_data/labels";
import { GOVT_READ_ROLES, GOVT_TYPE_ADMIN_ROLES, GOVT_WRITE_ROLES, PAYROLL_STAFF_ROLES, hasRole } from "../govt-advances/_roles";
import { getClaims } from "./_data/loaders";
import { CLAIM_TYPE_LABEL } from "./_data/labels";
import { CLAIM_STATUSES, CLAIM_TYPES } from "./_data/types";
import { ClaimsTable, type ClaimListRow } from "./ClaimsTable";

export const dynamic = "force-dynamic";

export default async function ClaimsPage(props: { searchParams: Promise<{ status?: string; claimType?: string; empId?: string }> }) {
  const tC = await getTranslations("payrollCommon");
  const sp = await props.searchParams;
  const roles = getSessionRoles();
  if (!hasRole(roles, GOVT_READ_ROLES)) {
    return (
      <>
        <PageHeader title="Employee claims" back="/hr/payroll" backLabel={tC("backToPayroll")} />
        <PermissionDenied module="employee claims" requiredRoles={GOVT_READ_ROLES} backHref="/hr/payroll" backLabel={tC("backToPayroll")} />
      </>
    );
  }
  const status = CLAIM_STATUSES.find((s) => s === sp.status);
  const claimType = CLAIM_TYPES.find((t) => t === sp.claimType);
  const claims = await getClaims({ ...(status ? { status } : {}), ...(claimType ? { claimType } : {}), ...(sp.empId ? { empId: sp.empId } : {}) });
  const labels = claims.data.length ? await getEmployeeLabels(claims.data.map((c) => c.employeeId)) : {};
  const selfOnly = !hasRole(roles, PAYROLL_STAFF_ROLES) && !roles.includes("hr_admin");
  const rows: ClaimListRow[] = claims.data.map((c) => ({
    id: c.id,
    claimNo: c.claimNo,
    employeeLabel: labels[c.employeeId] ?? (selfOnly ? "You" : `Employee ${formatShortId(c.employeeId)}`),
    claimType: c.claimType,
    claimedMinor: c.claimedMinor,
    entitlementMinor: c.entitlementMinor,
    approvedMinor: c.approvedMinor,
    status: c.status,
    createdAt: c.createdAt,
  }));

  return (
    <>
      <PageHeader
        title="Employee claims"
        subtitle="Leave travel, medical, children's education and tour claims, checked against pay-level entitlements."
        back="/hr/payroll"
        backLabel={tC("backToPayroll")}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {hasRole(roles, GOVT_TYPE_ADMIN_ROLES) && <Link href="/hr/payroll/claims/rules" className="btn">Entitlement rules</Link>}
            {hasRole(roles, GOVT_WRITE_ROLES) && <Link href="/hr/payroll/claims/new" className="btn primary">New claim</Link>}
          </div>
        }
      />
      <Card padding>
        <form method="get" style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ minWidth: 200 }}>
            <Field label="Status">
              <Select name="status" defaultValue={status ?? ""}>
                <option value="">All statuses</option>
                {CLAIM_STATUSES.map((s) => (<option key={s} value={s}>{CLAIM_STATUS_LABEL[s]}</option>))}
              </Select>
            </Field>
          </div>
          <div style={{ minWidth: 220 }}>
            <Field label="Claim type">
              <Select name="claimType" defaultValue={claimType ?? ""}>
                <option value="">All types</option>
                {CLAIM_TYPES.map((t) => (<option key={t} value={t}>{CLAIM_TYPE_LABEL[t]}</option>))}
              </Select>
            </Field>
          </div>
          <Button type="submit" variant="secondary">Apply filters</Button>
        </form>
      </Card>
      <DataSourceBadge source={claims.source} />
      {claims.source === "error" ? (
        <LoadErrorState result={claims} area="employee claims" backHref="/hr/payroll" backLabel={tC("backToPayroll")} />
      ) : (
        <ClaimsTable rows={rows} />
      )}
    </>
  );
}
