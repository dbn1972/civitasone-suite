import Link from "next/link";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Card, DataTable, PageHeader } from "@/app/_components/ds";
import { maskLast4 } from "@/app/_components/ds/Masked";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { formatShortId } from "@/lib/formatters";
import { hasAnyRole } from "../_data/guard";
import { getPensionCases } from "../_data/loaders";
import { PENSION_MAKER_ROLES, PENSION_READ_ROLES } from "../_data/roles";
import { getEmployeeLabels, labelFor } from "../_data/subject";

export const dynamic = "force-dynamic";

const STATUSES = [
  { v: "", l: "All" },
  { v: "computed", l: "Computed" },
  { v: "pending_sanction", l: "Pending sanction" },
  { v: "sanctioned", l: "Sanctioned" },
  { v: "returned", l: "Returned" },
];

type Row = { id: string; ref: string; officer: string; type: string; retirementDate: string; monthly: string; status: string; ppo: string };

const TYPE_LABEL: Record<string, string> = { superannuation: "Superannuation", voluntary: "Voluntary", premature: "Premature" };

export default async function PensionCasesPage(props: { searchParams?: Promise<{ status?: string }> }) {
  const roles = getSessionRoles();
  if (!hasAnyRole(roles, PENSION_READ_ROLES)) return <PermissionDenied module="pension cases" requiredRoles={PENSION_READ_ROLES} />;
  const status = ((await props.searchParams) ?? {}).status ?? "";
  const cases = await getPensionCases(status || undefined);
  const labels = await getEmployeeLabels(cases.data.map((c) => c.employeeId));
  const rows: Row[] = cases.data.map((c) => ({
    id: c.id,
    ref: formatShortId(c.id),
    officer: labelFor(labels, c.employeeId),
    type: TYPE_LABEL[c.retirementType] ?? c.retirementType,
    retirementDate: c.retirementDate,
    monthly: c.eligible ? c.monthlyPensionMinor : "",
    status: c.status,
    ppo: c.ppoNumber ? maskLast4(c.ppoNumber) : "",
  }));

  return (
    <>
      <PageHeader
        title="Pension cases"
        subtitle="Retirement cases from computation to sanction. The officer who opens a case cannot sanction it."
        back="/hr/pension"
        backLabel="Pension"
        actions={hasAnyRole(roles, PENSION_MAKER_ROLES) ? <Link className="btn primary" href="/hr/pension/cases/new">Open a pension case</Link> : undefined}
      />
      <nav aria-label="Filter by status" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 12px" }}>
        {STATUSES.map((s) => (
          <Link key={s.v || "all"} className={`btn sm ${s.v === status ? "primary" : "ghost"}`} aria-current={s.v === status ? "true" : undefined} href={s.v ? `/hr/pension/cases?status=${s.v}` : "/hr/pension/cases"}>
            {s.l}
          </Link>
        ))}
      </nav>
      {cases.source === "error" ? (
        <LoadErrorState result={cases} area="pension cases" backHref="/hr/pension" backLabel="Back to pension" />
      ) : (
        <Card padding>
          <DataSourceBadge source={cases.source} />
          <DataTable<Row>
            columns={[
              { key: "ref", label: "Case" },
              { key: "officer", label: "Officer" },
              { key: "type", label: "Retirement" },
              { key: "retirementDate", label: "Retires on", cellType: "date" },
              { key: "monthly", label: "Monthly pension", cellType: "amount", align: "right" },
              { key: "status", label: "Status", cellType: "status" },
              { key: "ppo", label: "PPO" },
            ]}
            rows={rows}
            rowLinkKey="id"
            rowLinkPrefix="/hr/pension/cases/"
            identifyingColumnKey="officer"
            sortable
            filterable
            pageSize={20}
            emptyIcon="🧾"
            emptyTitle="No pension cases"
            emptyMessage="No retirement cases match this filter yet."
          />
        </Card>
      )}
    </>
  );
}
