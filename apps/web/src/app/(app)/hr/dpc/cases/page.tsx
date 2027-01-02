import Link from "next/link";
import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Card, DataTable, PageHeader } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { formatShortId } from "@/lib/formatters";
import { hasAnyRole } from "../../pension/_data/guard";
import { DPC_MAKER_ROLES, DPC_READ_ROLES } from "./_data/roles";
import { getDesignationOptions, getDpcCases, nameMap } from "./_data/loaders";

export const dynamic = "force-dynamic";

const STATUSES = [
  { v: "", l: "All" },
  { v: "screened", l: "Screened" },
  { v: "panel_prepared", l: "Panel prepared" },
  { v: "held", l: "Meeting held" },
  { v: "approved", l: "Approved" },
  { v: "rejected", l: "Rejected" },
];

type Row = { id: string; ref: string; vacancyYear: string; feeder: string; target: string; asOf: string; vacancies: number; status: string };

export default async function DpcCasesPage(props: { searchParams?: Promise<{ status?: string }> }) {
  const roles = getSessionRoles();
  if (!hasAnyRole(roles, DPC_READ_ROLES)) return <PermissionDenied module="DPC cases" requiredRoles={DPC_READ_ROLES} />;
  const status = ((await props.searchParams) ?? {}).status ?? "";
  const [cases, desigs] = await Promise.all([getDpcCases(status || undefined), getDesignationOptions()]);
  const names = nameMap(desigs.data);
  const rows: Row[] = cases.data.map((c) => ({
    id: c.id,
    ref: formatShortId(c.id),
    vacancyYear: c.vacancyYear,
    feeder: names[c.feederDesignationId] ?? "Unknown grade",
    target: names[c.targetDesignationId] ?? "Unknown grade",
    asOf: c.asOf,
    vacancies: c.vacancies,
    status: c.status,
  }));

  return (
    <>
      <PageHeader
        title="DPC cases"
        subtitle="Departmental Promotion Committee cases: screen the feeder cadre, prepare the panel, record the meeting, then propose and decide the promotion orders."
        back="/hr/dpc"
        backLabel="DPC"
        actions={hasAnyRole(roles, DPC_MAKER_ROLES) ? <Link className="btn primary" href="/hr/dpc/cases/new">Screen a new vacancy year</Link> : undefined}
      />
      <nav aria-label="Filter by status" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 12px" }}>
        {STATUSES.map((s) => (
          <Link key={s.v || "all"} className={`btn sm ${s.v === status ? "primary" : "ghost"}`} aria-current={s.v === status ? "true" : undefined} href={s.v ? `/hr/dpc/cases?status=${s.v}` : "/hr/dpc/cases"}>
            {s.l}
          </Link>
        ))}
      </nav>
      {cases.source === "error" ? (
        <LoadErrorState result={cases} area="DPC cases" backHref="/hr/dpc" backLabel="Back to DPC" />
      ) : (
        <Card padding>
          <DataSourceBadge source={cases.source} />
          <DataTable<Row>
            columns={[
              { key: "ref", label: "Case" },
              { key: "vacancyYear", label: "Vacancy year" },
              { key: "feeder", label: "Feeder grade" },
              { key: "target", label: "Promotion to" },
              { key: "asOf", label: "Screened as on", cellType: "date" },
              { key: "vacancies", label: "Vacancies", align: "right" },
              { key: "status", label: "Status", cellType: "status" },
            ]}
            rows={rows}
            rowLinkKey="id"
            rowLinkPrefix="/hr/dpc/cases/"
            identifyingColumnKey="vacancyYear"
            sortable
            filterable
            pageSize={20}
            emptyIcon="📋"
            emptyTitle="No DPC cases"
            emptyMessage="No committee cases match this filter yet."
          />
        </Card>
      )}
    </>
  );
}
