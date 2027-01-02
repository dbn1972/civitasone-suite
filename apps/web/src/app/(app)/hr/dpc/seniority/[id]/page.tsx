import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Card, DataTable, DetailList, PageHeader, StatusPill } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { formatIndianDate } from "@/lib/formatters";
import { hasAnyRole } from "../../../pension/_data/guard";
import { DPC_READ_ROLES } from "../../cases/_data/roles";
import { getSeniorityList } from "../../cases/_data/loaders";

export const dynamic = "force-dynamic";

type Row = { rank: number; officer: string; dateInGrade: string; dob: string; rosterPoint: string; trace: string };

export default async function SeniorityListDetailPage(props: { params: Promise<{ id: string }> }) {
  if (!hasAnyRole(getSessionRoles(), DPC_READ_ROLES)) return <PermissionDenied module="seniority lists" requiredRoles={DPC_READ_ROLES} />;
  const { id } = await props.params;
  const res = await getSeniorityList(id);
  if (res.source === "error" || !res.data) {
    return (
      <>
        <PageHeader title="Seniority list" back="/hr/dpc/seniority" backLabel="Seniority lists" />
        <LoadErrorState result={res} area="this seniority list" backHref="/hr/dpc/seniority" backLabel="Back to seniority lists" />
      </>
    );
  }
  const l = res.data;
  const rows: Row[] = l.entries.map((e) => ({
    rank: e.rank,
    officer: e.employeeNo ? `${e.fullName} (${e.employeeNo})` : e.fullName,
    dateInGrade: e.dateInGrade ?? "",
    dob: e.dateOfBirth ?? "",
    rosterPoint: e.rosterPoint ?? "",
    trace: e.tieBreakTrace,
  }));
  return (
    <>
      <PageHeader
        title={`Seniority list, version ${l.versionNo}`}
        subtitle={`Ranked as on ${formatIndianDate(l.asOf)}. The tie-break column shows how equal dates were separated.`}
        back="/hr/dpc/seniority"
        backLabel="Seniority lists"
      />
      <DataSourceBadge source={res.source} />
      <Card padding>
        <DetailList
          items={[
            { label: "Version", value: String(l.versionNo) },
            { label: "Status", value: <StatusPill status={l.status} /> },
            { label: "As on", value: formatIndianDate(l.asOf) },
            { label: "Tie-break rule", value: l.tieBreakRule ?? "Not recorded", wide: true },
          ]}
        />
      </Card>
      <Card title={`Ranked officers (${rows.length})`} padding>
        <DataTable<Row>
          columns={[
            { key: "rank", label: "Rank", align: "right" },
            { key: "officer", label: "Officer" },
            { key: "dateInGrade", label: "In grade since", cellType: "date" },
            { key: "dob", label: "Date of birth", cellType: "date" },
            { key: "rosterPoint", label: "Roster point" },
            { key: "trace", label: "Tie-break trace" },
          ]}
          rows={rows}
          identifyingColumnKey="officer"
          sortable
          filterable
          pageSize={50}
          emptyIcon="📑"
          emptyTitle="Empty list"
          emptyMessage="No officers were ranked in this version."
        />
      </Card>
    </>
  );
}
