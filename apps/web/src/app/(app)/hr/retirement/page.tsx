/**
 * Retirement & Separation page — Sprint 14 / Lifecycle Phase 2
 * Top section: RetirementDashboard (card grid, next 6 months)
 * Middle: RetirementProcessWizard (interactive 5-step checklist)
 * Bottom: full register DataTable
 */
import { PageHeader, StatGrid, StatCard, Card, DataTable, LoadErrorState } from "../../../_components/ds";
import { DataSourceBadge } from "../../../_components/DataSourceBadge";
import { PermissionDenied } from "../../../_components/PermissionDenied";
import { fetchJson, type LoaderResult } from "@/app/_data/apiClient";
import { getEmployeeById } from "../../../_data/loaders";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { partitionRetirements, SEPARATION_TYPES } from "@/lib/retirement";
import { humanizeStatus } from "@/lib/formatters";
import type { RetirementRow } from "./_components/RetirementDashboard";
import { RetirementCaseWorkspace } from "./_components/RetirementCaseWorkspace";
import { InitiateSeparationAction } from "./_components/InitiateSeparationAction";
import { getTranslations } from "next-intl/server";
import { HR_ADMIN_TIER_ROLES, HR_STAFF_ROLES } from "@/lib/auth/workRoles";

// GAP-HR-RETIREMENT-06: retirement/separation is a DPDP-sensitive
// lifecycle event (separation types "death"/"termination" among them);
// the page previously had no role check of its own and relied on the
// generic RefreshErrorState fallback for a 403, which reads like an
// outage rather than a permission boundary. Matches the backend's own
// HR_ROLES (lifecycle/m7-list-routes.ts's GET /v1/hrms/retirements).
const RETIREMENT_ROLES = HR_STAFF_ROLES;

async function getData(): Promise<LoaderResult<RetirementRow[]>> {
  return fetchJson<unknown, RetirementRow[]>("/api/v1/hrms/retirements", [], {
    telemetryKey: "hr.retirement",
    mapResponse: (p) => {
      const arr = Array.isArray(p) ? p : (p as { data?: RetirementRow[] })?.data;
      return Array.isArray(arr) ? arr : null;
    },
  });
}

export default async function RetirementPage(
  props: {
    searchParams?: Promise<{ empId?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const t = await getTranslations("retirement");
  const roles = getSessionRoles();
  if (!RETIREMENT_ROLES.some((r) => roles.includes(r))) {
    return (
      <div className="page-main wrap">
        <PermissionDenied module={t("title")} requiredRoles={RETIREMENT_ROLES} backHref="/hr" />
      </div>
    );
  }

  // HIGH fix: separation had no reachable "initiate" UI anywhere -- this
  // page already listed every separation but had no create action. ?empId=
  // arrives from the employee detail page's new "Initiate Separation" Quick
  // Action; resolved here (server-side, same loader the employee detail page
  // itself uses) so the form opens pre-filled with a real name instead of a
  // bare id.
  const prefillEmployeeId = searchParams?.empId;
  const prefillEmployee = prefillEmployeeId ? await getEmployeeById(prefillEmployeeId) : null;
  const prefillEmployeeName = prefillEmployee?.data?.name;
  const prefillEmployeeStatus = prefillEmployee?.data?.status;

  // GAP-HR-RETIREMENT-04: pre-compute a translated label server-side (this
  // is a server component, so next-intl's client useTranslations isn't
  // available here) instead of showing the raw lowercase enum in the
  // register.
  const tType = await getTranslations("initiateSeparation");
  function typeLabel(separationType: string | undefined): string {
    if (!separationType) return t("typeSuperannuation");
    const key = separationType.toLowerCase();
    return (SEPARATION_TYPES as readonly string[]).includes(key)
      ? tType(`separationType_${key}`)
      : humanizeStatus(separationType);
  }

  const COLUMNS: { key: keyof RetirementRow & string; label: string; cellType?: "status" }[] = [
    { key: "employee",           label: t("colEmployee") },
    { key: "department",         label: t("colDepartment") },
    { key: "designation",        label: t("colDesignation") },
    { key: "superannuationDate", label: t("colRetirementDate") },
    { key: "separationTypeLabel",label: t("colType") },
    { key: "status",             label: t("colStatus"), cellType: "status" },
  ];
  const { data: rawItems, source, status, errorMessage } = await getData();
  const errored = source === "error";
  const items = rawItems.map((i) => ({ ...i, separationTypeLabel: typeLabel(i.separationType) }));

  // GAP-HR-RETIREMENT-05: the same partition the dashboard cards and the wizard
  // use, so the KPIs and the dashboard's own "n upcoming / n overdue" line can
  // never disagree.
  const { upcoming: upcomingRows, overdue: overdueRows } = partitionRetirements(items);
  const upcoming = upcomingRows.length;
  const overdue = overdueRows.length;
  // GAP-HR-RETIREMENT-03: "Processed" counted status === "completed", which
  // nothing in this codebase ever sets (hrms_separations.status defaults to
  // "initiated" and no code path advances it -- confirmed by grep). Shown
  // as "Initiated" instead until a real status-transition workflow is
  // designed (needs a business owner, see the item's own decision note);
  // this is the item's own stated interim default, not a fabricated fix.
  const initiatedCount = items.filter((i) => i.status === "initiated").length;
  // GAP-HR-RETIREMENT-03: the zod enum is lowercase "vrs"
  // (lifecycle/validators.ts's separateBody) -- comparing against the
  // uppercase literal "VRS" made this stat permanently 0.
  const vrs = items.filter((i) => (i.separationType ?? "").toLowerCase() === "vrs").length;

  return (
    <div className="page-main wrap">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        back="/hr" backLabel={t("backLabel")}
        actions={<InitiateSeparationAction prefillEmployeeId={prefillEmployeeId} prefillEmployeeName={prefillEmployeeName} prefillEmployeeStatus={prefillEmployeeStatus} />}
      />
      <DataSourceBadge source={source} message={t("loadErrorMessage")} />

      {/* KPI strip */}
      <StatGrid>
        <StatCard icon="👴" iconBg="var(--infobg)" label={t("statTotal")}     value={errored ? null : items.length} />
        <StatCard icon="📅" iconBg="var(--warnbg)" label={t("statUpcoming")} value={errored ? null : upcoming} />
        <StatCard icon="⏰" iconBg="var(--badbg)" label={t("statOverdue")} value={errored ? null : overdue} />
        <StatCard icon="✅" iconBg="var(--goodbg)" label={t("statInitiated")} value={errored ? null : initiatedCount} />
        <StatCard icon="📝" iconBg="var(--bg)" label={t("statVrs")}          value={errored ? null : vrs} />
      </StatGrid>

      {/* Card grid + wizard, bound to the same selected retiree */}
      {!errored && (
        <RetirementCaseWorkspace
          rows={items}
          // Issue PPO API (lifecycle/routes.ts HR_ADMIN_ROLES) is hr_admin/super_admin only;
          // hr_officer may view the page but not issue.
          canIssuePpo={roles.some((r) => HR_ADMIN_TIER_ROLES.includes(r))}
        />
      )}

      {/* Full register */}
      <div style={{ marginTop: 16 }}>
        <Card title={t("cardTitle")}>
          {errored ? (
            <div className="pad">
              {/* GAP-HR-RETIREMENT-06: LoadErrorState (403-aware) rather
                  than RefreshErrorState so a permission failure reads as
                  one, though the role gate above should now make that path
                  unreachable via the UI -- kept as defense in depth in case
                  the backend HR_ROLES list and this page's ever drift. */}
              <LoadErrorState result={{ status, errorMessage }} area="retirement" backHref="/hr" />
            </div>
          ) : (
            <DataTable<RetirementRow & { separationTypeLabel: string }>
              columns={COLUMNS}
              rows={items}
              sortable
              filterable
              filterPlaceholder={t("filterPlaceholder")}
              pageSize={15}
              emptyIcon="🎓"
              emptyTitle={t("emptyTitle")}
              emptyMessage={t("emptyMessage")}
            />
          )}
        </Card>
      </div>
    </div>
  );
}
