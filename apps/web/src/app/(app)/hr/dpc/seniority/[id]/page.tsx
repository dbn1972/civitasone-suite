import { getTranslations } from "next-intl/server";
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
  const t = await getTranslations("dpcSeniorityActions");
  if (!hasAnyRole(getSessionRoles(), DPC_READ_ROLES)) return <PermissionDenied module={t("detail.permModule")} requiredRoles={DPC_READ_ROLES} />;
  const { id } = await props.params;
  const res = await getSeniorityList(id);
  if (res.source === "error" || !res.data) {
    return (
      <>
        <PageHeader title={t("detail.errorTitle")} back="/hr/dpc/seniority" backLabel={t("detail.backLabel")} />
        <LoadErrorState result={res} area={t("detail.thisListArea")} backHref="/hr/dpc/seniority" backLabel={t("detail.backToLists")} />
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
        title={t("detail.heading", { version: l.versionNo })}
        subtitle={t("detail.subtitle", { date: formatIndianDate(l.asOf) })}
        back="/hr/dpc/seniority"
        backLabel={t("detail.backLabel")}
      />
      <DataSourceBadge source={res.source} />
      <Card padding>
        <DetailList
          items={[
            { label: t("detail.lblVersion"), value: String(l.versionNo) },
            { label: t("detail.lblStatus"), value: <StatusPill status={l.status} /> },
            { label: t("detail.lblAsOn"), value: formatIndianDate(l.asOf) },
            { label: t("detail.lblTieBreak"), value: l.tieBreakRule ?? t("detail.notRecorded"), wide: true },
          ]}
        />
      </Card>
      <Card title={t("detail.rankedTitle", { count: rows.length })} padding>
        <DataTable<Row>
          columns={[
            { key: "rank", label: t("detail.colRank"), align: "right" },
            { key: "officer", label: t("detail.colOfficer") },
            { key: "dateInGrade", label: t("detail.colInGrade"), cellType: "date" },
            { key: "dob", label: t("detail.colDob"), cellType: "date" },
            { key: "rosterPoint", label: t("detail.colRoster") },
            { key: "trace", label: t("detail.colTrace") },
          ]}
          rows={rows}
          identifyingColumnKey="officer"
          sortable
          filterable
          pageSize={50}
          emptyIcon="📑"
          emptyTitle={t("detail.emptyTitle")}
          emptyMessage={t("detail.emptyMessage")}
        />
      </Card>
    </>
  );
}
