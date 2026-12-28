"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isLinkableCrumb } from "./navRouteManifest";
import { useShellT } from "./useShellT";

/** Human-readable label overrides for URL segments. */
const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  finance: "Finance",
  hr: "HR & Payroll",
  crm: "CRM",
  helpdesk: "Helpdesk",
  procurement: "Procurement",
  projects: "Projects",
  grants: "Grants",
  estab: "Establishment",
  assets: "Assets",
  stock: "Stock",
  audit: "Audit",
  legal: "Legal",
  reports: "Reports",
  knowledge: "Knowledge",
  notifications: "Notifications",
  learning: "Learning",
  billing: "Billing",
  revenue: "Revenue",
  works: "Works",
  citizen: "Citizen Portal",
  visitor: "Visitor Mgmt",
  // UAT-P3 (NAV-06): plain labels, not slug-derived ("Meeting Mgmt", "Grn", "Instances").
  meeting: "Meetings",
  grn: "GRN",
  instances: "Approvals",
  court: "Court Mgmt",
  inspection: "Inspection",
  locations: "Locations",
  ai: "AI & Copilot",
  field: "Field Ops",
  loyalty: "Loyalty",
  catalogue: "Catalogue",
  cdp: "CDP",
  journeys: "Journeys",
  recommendations: "Recommendations",
  identity: "Identity",
  tenant: "Tenant",
  "tenant-admin": "Tenant Admin",
  change: "Change & Release",
  setup: "Getting Started",
  help: "Help Centre",
  analytics: "Analytics",
  workflow: "Workflow",
  admin: "Admin",
  // GAP-INSTALL-{MODULES,SILOS,STAGES}-05: install segment labels so the
  // global breadcrumb reads "Install / Modules" instead of the raw segment,
  // letting the subpages drop their duplicate local Breadcrumb landmark.
  install: "Install",
  console: "Console",
  stages: "Stages",
  steps: "Steps",
  modules: "Modules",
  silos: "Silo Provisions",
  "domain-packs": "Domain Packs",
  // GAP-TENANT-ADMIN-USERS-06: tenant-admin segments whose Title Case fallback reads
  // wrong (acronyms, hyphenated names), now that the pages dropped their local
  // Breadcrumb and rely on this one global trail.
  "api-keys": "API Keys",
  "ai-plugins": "AI Plugins",
  breakglass: "Break-Glass",
  mfa: "MFA",
  sso: "SSO",
  siem: "SIEM",
  idp: "Identity Providers",
  "org-hierarchy": "Organization Hierarchy",
  "org-type": "Organization Type",
  "platform-config": "Platform Config",
  "data-export": "Data Export",
  // HR sub-routes
  employees: "Employees",
  attendance: "Attendance",
  leave: "Leave",
  payroll: "Payroll",
  recruitment: "Recruitment",
  appraisals: "Appraisals",
  training: "Training",
  "org-chart": "Org Chart",
  // HR/Payroll acronyms & segments whose Title Case fallback reads wrong
  // (manual review F5: the GPF breadcrumb rendered "Gpf").
  gpf: "GPF",
  nps: "NPS",
  pt: "Professional Tax",
  esi: "ESI",
  pf: "PF",
  tds: "TDS",
  ctc: "CTC",
  ddo: "DDO",
  fnf: "Full & Final",
  form16: "Form 16",
  "off-cycle": "Off-Cycle",
  "income-tax": "Income Tax",
  // Finance sub-routes
  budget: "Budget",
  expenditure: "Expenditure",
  treasury: "Treasury",
  accounting: "Accounting",
  vendors: "Vendors",
  statutory: "Statutory",
  // misc
  new: "New",
  edit: "Edit",
  settings: "Settings",
  import: "Import",
  export: "Export",
  "salary-slips": "Salary Slips",
  "pay-groups": "Pay Groups",
  "chart-of-accounts": "Chart of Accounts",
  "general-ledger": "General Ledger",
  "audit-paras": "Audit Paras",
  "budget-formulation": "Budget Formulation",
  "bill-processing": "Bill Processing",
  "period-close": "Period Close",
  "fiscal-years": "Fiscal Years",
};

function labelFor(segment: string): string {
  if (SEGMENT_LABELS[segment]) return SEGMENT_LABELS[segment];
  // Convert kebab-case / snake_case to Title Case
  return segment
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function isId(segment: string): boolean {
  return /^\d+$/.test(segment) || /^[0-9a-f-]{8,}$/i.test(segment);
}

export function AutoBreadcrumb() {
  const pathname = usePathname() ?? "/";
  // UAT-P3 (H-1): every crumb label translates (appNav.crumb.<segment>); a
  // segment with no message keeps the English label / Title Case fallback.
  const t = useShellT("appNav");
  const segments = pathname.split("/").filter(Boolean);

  // Skip dynamic [id] segments — show their parent context only
  const crumbs: Array<{ label: string; href: string }> = [];
  let path = "";
  for (const seg of segments) {
    path += "/" + seg;
    if (isId(seg)) continue; // skip UUID / numeric IDs
    crumbs.push({ label: t(`crumb.${seg}`, labelFor(seg)), href: path });
  }

  if (crumbs.length === 0) return <b>CivitasOne</b>;
  if (crumbs.length === 1) return <b>{crumbs[0].label}</b>;

  return (
    <ol
      className="auto-crumb"
      style={{ display: "flex", alignItems: "center", gap: 4, margin: 0, padding: 0, listStyle: "none", fontSize: 13 }}
    >
      {crumbs.map((crumb, i) => {
        const isLast = i === crumbs.length - 1;
        return (
          <li key={crumb.href} style={{ display: "flex", alignItems: "center", gap: 4 }}>
            {i > 0 && (
              <span aria-hidden="true" className="auto-crumb-sep" style={{ opacity: 0.5, fontSize: 12 }}>›</span>
            )}
            {isLast ? (
              <b aria-current="page">{crumb.label}</b>
            ) : isLinkableCrumb(crumb.href) ? (
              <Link
                href={crumb.href}
                style={{ color: "var(--ink2, #667085)", textDecoration: "none" }}
              >
                {crumb.label}
              </Link>
            ) : (
              // Ancestor segment with no index route (a pure grouping like
              // /finance/budget): show it for context but never as a dead link.
              <span style={{ color: "var(--ink2, #667085)" }}>{crumb.label}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
