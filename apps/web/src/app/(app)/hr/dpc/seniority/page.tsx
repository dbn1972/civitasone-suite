import { getTranslations } from "next-intl/server";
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
  const t = await getTranslations("dpcSeniorityActions");
  const roles = getSessionRoles();
  if (!hasAnyRole(roles, DPC_READ_ROLES)) return <PermissionDenied module={t("list.permModule")} requiredRoles={DPC_READ_ROLES} />;
  const [lists, desigs, depts] = await Promise.all([getSeniorityLists(), getDesignationOptions(), getDepartmentOptions()]);
  const gradeNames = nameMap(desigs.data);
  const deptNames = nameMap(depts.data);
  const rows: Row[] = lists.data.map((l) => ({
    id: l.id,
    grade: gradeNames[l.designationId] ?? t("list.unknownGrade"),
    department: l.departmentId ? (deptNames[l.departmentId] ?? t("list.unknownDepartment")) : t("list.allDepartments"),
    asOf: l.asOf,
    version: l.versionNo,
    status: l.status,
    entries: l.entryCount,
    tieBreak: l.tieBreakRule ?? "",
  }));

  return (
    <>
      <PageHeader
        title={t("list.title")}
        subtitle={t("list.subtitle")}
        back="/hr/dpc"
        backLabel={t("list.backLabel")}
      />
      {hasAnyRole(roles, DPC_MAKER_ROLES) && desigs.source !== "error" && (
        <GenerateCadreListForm designations={desigs.data} departments={depts.source === "error" ? [] : depts.data} />
      )}
      {lists.source === "error" ? (
        <LoadErrorState result={lists} area={t("list.listsArea")} backHref="/hr/dpc" backLabel={t("list.backToDpc")} />
      ) : (
        <Card padding>
          <DataSourceBadge source={lists.source} />
          <DataTable<Row>
            columns={[
              { key: "grade", label: t("list.colGrade") },
              { key: "department", label: t("list.colDepartment") },
              { key: "asOf", label: t("list.colAsOn"), cellType: "date" },
              { key: "version", label: t("list.colVersion"), align: "right" },
              { key: "status", label: t("list.colStatus"), cellType: "status" },
              { key: "entries", label: t("list.colOfficers"), align: "right" },
              { key: "tieBreak", label: t("list.colTieBreak") },
            ]}
            rows={rows}
            rowLinkKey="id"
            rowLinkPrefix="/hr/dpc/seniority/"
            identifyingColumnKey="grade"
            sortable
            filterable
            pageSize={20}
            emptyIcon="📑"
            emptyTitle={t("list.emptyTitle")}
            emptyMessage={t("list.emptyMessage")}
          />
        </Card>
      )}
    </>
  );
}
