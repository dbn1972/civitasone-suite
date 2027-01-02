import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Card, DataTable, PageHeader } from "@/app/_components/ds";
import { LoadErrorState } from "@/app/_components/ds/LoadErrorState";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { hasAnyRole } from "../../pension/_data/guard";
import { DPC_MAKER_ROLES, DPC_READ_ROLES } from "../cases/_data/roles";
import { getDepartmentOptions, getDesignationOptions, getSeniorityLists, nameMap } from "../cases/_data/loaders";
import { GenerateCadreListForm } from "./GenerateCadreListForm";

export const dynamic = "force-dynamic";

type Row = { id: string; grade: string; department: string; asOf: string; version: number; status: string; entries: number; tieBreak: string };

export default async function SeniorityListsPage() {
  const roles = getSessionRoles();
  if (!hasAnyRole(roles, DPC_READ_ROLES)) return <PermissionDenied module="seniority lists" requiredRoles={DPC_READ_ROLES} />;
  const [lists, desigs, depts] = await Promise.all([getSeniorityLists(), getDesignationOptions(), getDepartmentOptions()]);
  const gradeNames = nameMap(desigs.data);
  const deptNames = nameMap(depts.data);
  const rows: Row[] = lists.data.map((l) => ({
    id: l.id,
    grade: gradeNames[l.designationId] ?? "Unknown grade",
    department: l.departmentId ? (deptNames[l.departmentId] ?? "Unknown department") : "All departments",
    asOf: l.asOf,
    version: l.versionNo,
    status: l.status,
    entries: l.entryCount,
    tieBreak: l.tieBreakRule ?? "",
  }));

  return (
    <>
      <PageHeader
        title="Seniority lists"
        subtitle="Cadre seniority lists by grade. Each generation is a new version, so earlier rankings stay on record."
        back="/hr/dpc"
        backLabel="DPC"
      />
      {hasAnyRole(roles, DPC_MAKER_ROLES) && desigs.source !== "error" && (
        <GenerateCadreListForm designations={desigs.data} departments={depts.source === "error" ? [] : depts.data} />
      )}
      {lists.source === "error" ? (
        <LoadErrorState result={lists} area="seniority lists" backHref="/hr/dpc" backLabel="Back to DPC" />
      ) : (
        <Card padding>
          <DataSourceBadge source={lists.source} />
          <DataTable<Row>
            columns={[
              { key: "grade", label: "Grade" },
              { key: "department", label: "Department" },
              { key: "asOf", label: "As on", cellType: "date" },
              { key: "version", label: "Version", align: "right" },
              { key: "status", label: "Status", cellType: "status" },
              { key: "entries", label: "Officers", align: "right" },
              { key: "tieBreak", label: "Tie-break rule" },
            ]}
            rows={rows}
            rowLinkKey="id"
            rowLinkPrefix="/hr/dpc/seniority/"
            identifyingColumnKey="grade"
            sortable
            filterable
            pageSize={20}
            emptyIcon="📑"
            emptyTitle="No seniority lists"
            emptyMessage="Generate the first list for a grade above."
          />
        </Card>
      )}
    </>
  );
}
