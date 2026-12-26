import { DataSourceBadge } from "@/app/_components/DataSourceBadge";
import { PageHeader, StatGrid, StatCard, Card } from "@/app/_components/ds";
import { getSADashboard, getSAOperationsSnapshot } from "@/app/_data/loaders";
import { SADashboardTable } from "./SADashboardTable";
import { AdminAccessDenied, sessionHasAnyRole } from "../_components/AdminAccessGate";
import { PLATFORM_ADMIN_ROLES } from "@/lib/auth/adminRoles";
import { tileNotes } from "./saDashboardNotes";

export default async function SaDashboardPage() {
  // GAP-ADMIN-SA-DASHBOARD: platform-operator screen -- gate before any loader runs so an
  // unauthorized caller sees "Access restricted", not operator chrome.
  if (!sessionHasAnyRole(PLATFORM_ADMIN_ROLES)) {
    return <AdminAccessDenied title="Super Admin Dashboard" area="the super admin dashboard" roles={PLATFORM_ADMIN_ROLES} />;
  }
  const [{ data: dashboard, source }, { data: operations, source: opsSource }] = await Promise.all([
    getSADashboard(),
    getSAOperationsSnapshot(),
  ]);
  // GAP-ADMIN-SA-DASHBOARD-01: a missing/failed activeTenants used to be
  // coerced to a fabricated "0" via `?? 0`. Unknown is "—"; a real 0
  // from the API (admin-service sa-dashboard.ts countActive()) still shows 0.
  const tenants = dashboard.activeTenants == null || !Number.isFinite(Number(dashboard.activeTenants))
    ? "—"
    : Number(dashboard.activeTenants);
  // totalUsers is an honest `null` from the backend when no cross-tenant user
  // count exists to report (see services/admin-service/.../health/sa-dashboard.ts's
  // doc comment: identity-service's user store is tenant-scoped only, so
  // there is no real platform-wide total to source) — show "—", never a
  // fabricated 0, same convention as this file's own uptime/services handling
  // below and apps/web/.../tenant-admin/mfa/page.tsx's unavailable-count case.
  const users = dashboard.totalUsers == null ? "—" : Number(dashboard.totalUsers);
  // No backend populates `dashboard.uptime` (admin-service GET /v1/admin/sa-dashboard
  // returns activeTenants/totalUsers/metrics only) and no real "% uptime over time" telemetry
  // exists anywhere in the platform yet — admin-service's own operations snapshot
  // lists "Uptime Kuma" under externalMonitorRecommendation as a tool still to be
  // ADDED. So there is nothing honest to compute here yet; show "—" instead of a
  // fabricated number until that field (or real uptime infra) is real.
  const uptime = String(dashboard.uptime ?? "—");
  const uptimeAvailable = dashboard.uptime != null;

  // "Services" reflects the real, live PM2 fleet snapshot (GET /v1/admin/operations,
  // already used by the ops tooling) — services actually online vs. declared —
  // instead of a hardcoded "33". "—" when the snapshot itself failed to load, or
  // when PM2 wasn't reachable (pm2Available: false): in that case "online" would
  // mean "unknown", not "confirmed zero".
  const opsSummary = (operations.summary ?? {}) as Record<string, unknown>;
  const opsLoadFailed = opsSource === "error";
  const pm2Unreachable = !opsLoadFailed && operations.pm2Available === false;
  const opsUnavailable = opsLoadFailed || pm2Unreachable;
  const notes = tileNotes({ usersAvailable: dashboard.totalUsers != null, uptimeAvailable });
  const servicesLabel = opsUnavailable
    ? "—"
    : `${Number(opsSummary.onlineProcesses ?? 0)}/${Number(opsSummary.totalProcesses ?? 0)}`;

  return (
    <div className="page-main wrap">
      <PageHeader
        title="Super Admin Dashboard"
        subtitle="Platform-wide tenants, users, uptime and service status."
        back="/admin"
        actions={source === "error" ? <DataSourceBadge source={source} /> : null}
      />
      {opsLoadFailed && <DataSourceBadge source="error" message="Service status could not be loaded" />}
      {pm2Unreachable && <DataSourceBadge source="error" message="Service manager not reachable" />}
      <StatGrid>
        <StatCard icon="🏢" tone="info" label="Active Tenants" hint="Tenants whose status is Active in the admin directory. The Tenants page also lists suspended, trial and draft tenants, so its Total Tenants is higher." value={tenants} />
        <StatCard icon="👥" tone="good" label="Total Users" value={users} />
        <StatCard icon="💚" iconBg={uptimeAvailable ? "var(--warnbg)" : "var(--line2)"} label="Platform Uptime" value={uptime} />
        <StatCard icon="📊" iconBg={opsUnavailable ? "var(--line2)" : "var(--infobg)"} label="Services" value={servicesLabel} />
      </StatGrid>
      {notes.length > 0 && (
        <ul aria-label="Unavailable figures" style={{ margin: "0 0 14px", paddingLeft: 18, fontSize: 12.5, color: "var(--mut)" }}>
          {notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
      <Card title="Platform KPIs">
        <SADashboardTable dashboard={dashboard} source={source === "error" ? "error" : "api"} />
      </Card>
    </div>
  );
}
