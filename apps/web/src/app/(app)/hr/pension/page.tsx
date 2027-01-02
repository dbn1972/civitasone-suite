import Link from "next/link";
import { PermissionDenied } from "@/app/_components/PermissionDenied";
import { Card, PageHeader } from "@/app/_components/ds";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { hasAnyRole } from "./_data/guard";
import { PENSION_READ_ROLES } from "./_data/roles";

export const dynamic = "force-dynamic";

const SECTIONS = [
  { href: "/hr/pension/cases", title: "Pension cases", text: "Open a retirement case, review the computed pension, gratuity and commutation, and take it through sanction and any pay-commission revision." },
  { href: "/hr/pension/family-awards", title: "Family pension awards", text: "Record a family pension after an officer's death and have a different officer sanction it." },
];

export default function PensionHubPage() {
  if (!hasAnyRole(getSessionRoles(), PENSION_READ_ROLES)) return <PermissionDenied module="pension" requiredRoles={PENSION_READ_ROLES} />;
  return (
    <>
      <PageHeader title="Pension" subtitle="Retirement benefits from computation to sanction." back="/hr" backLabel="HR" />
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
        {SECTIONS.map((s) => (
          <Card key={s.href} title={s.title} padding>
            <p style={{ fontSize: 13, color: "var(--ink2)", marginTop: 0 }}>{s.text}</p>
            <Link className="btn secondary" href={s.href}>Open {s.title.toLowerCase()}</Link>
          </Card>
        ))}
      </div>
    </>
  );
}
