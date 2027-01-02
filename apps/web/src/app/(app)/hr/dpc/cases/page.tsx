import Link from "next/link";
import { getTranslations } from "next-intl/server";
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
  { v: "", k: "statusAll" },
  { v: "screened", k: "statusScreened" },
  { v: "panel_prepared", k: "statusPanelPrepared" },
  { v: "held", k: "statusHeld" },
  { v: "approved", k: "statusApproved" },
  { v: "rejected", k: "statusRejected" },
] as const;

type Row = { id: string; ref: string; vacancyYear: string; feeder: string; target: string; asOf: string; vacancies: number; status: string };

export default async function DpcCasesPage(props: { searchParams?: Promise<{ status?: string }> }) {
  const t = await getTranslations("dpc");
  const roles = getSessionRoles();
  if (!hasAnyRole(roles, DPC_READ_ROLES)) return <PermissionDenied module={t("cases.permModule")} requiredRoles={DPC_READ_ROLES} />;
  const status = ((await props.searchParams) ?? {}).status ?? "";
  const [cases, desigs] = await Promise.all([getDpcCases(status || undefined), getDesignationOptions()]);
  const names = nameMap(desigs.data);
  const rows: Row[] = cases.data.map((c) => ({
    id: c.id,
    ref: formatShortId(c.id),
    vacancyYear: c.vacancyYear,
    feeder: names[c.feederDesignationId] ?? t("cases.unknownGrade"),
    target: names[c.targetDesignationId] ?? t("cases.unknownGrade"),
    asOf: c.asOf,
    vacancies: c.vacancies,
    status: c.status,
  }));

  return (
    <>
      <PageHeader
        title={t("cases.title")}
        subtitle={t("cases.subtitle")}
        back="/hr/dpc"
        backLabel={t("cases.backLabel")}
        actions={hasAnyRole(roles, DPC_MAKER_ROLES) ? <Link className="btn primary" href="/hr/dpc/cases/new">{t("cases.newCase")}</Link> : undefined}
      />
      <nav aria-label={t("cases.filterLabel")} style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 12px" }}>
        {STATUSES.map((s) => (
          <Link key={s.v || "all"} className={`btn sm ${s.v === status ? "primary" : "ghost"}`} aria-current={s.v === status ? "true" : undefined} href={s.v ? `/hr/dpc/cases?status=${s.v}` : "/hr/dpc/cases"}>
            {t(`cases.${s.k}`)}
          </Link>
        ))}
      </nav>
      {cases.source === "error" ? (
        <LoadErrorState result={cases} area={t("cases.permModule")} backHref="/hr/dpc" backLabel={t("cases.backToDpc")} />
      ) : (
        <Card padding>
          <DataSourceBadge source={cases.source} />
          <DataTable<Row>
            columns={[
              { key: "ref", label: t("cases.colCase") },
              { key: "vacancyYear", label: t("cases.colVacancyYear") },
              { key: "feeder", label: t("cases.colFeeder") },
              { key: "target", label: t("cases.colTarget") },
              { key: "asOf", label: t("cases.colAsOf"), cellType: "date" },
              { key: "vacancies", label: t("cases.colVacancies"), align: "right" },
              { key: "status", label: t("cases.colStatus"), cellType: "status" },
            ]}
            rows={rows}
            rowLinkKey="id"
            rowLinkPrefix="/hr/dpc/cases/"
            identifyingColumnKey="vacancyYear"
            sortable
            filterable
            pageSize={20}
            emptyIcon="📋"
            emptyTitle={t("cases.emptyTitle")}
            emptyMessage={t("cases.emptyMessage")}
          />
        </Card>
      )}
    </>
  );
}
