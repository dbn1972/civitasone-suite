import type { ReactNode } from "react";
import { requireAnyRole } from "@/lib/auth/roleGuard";
import { LEGAL_OPERATOR_ROLES } from "@/lib/auth/navRoles";

// legal-service admits only legal_officer / legal_admin / super_admin on POST /v1/legal/opinions
// (opinions/routes.ts LEGAL_ROLES). audit_officer clears the module gate and can READ opinions, but
// seeking one 403s, so it is sent back to the Legal hub rather than shown a form that fails on submit.
// Companion to the cases/new, dashboard and notices guards (PR #2599); narrowing only, server stays authoritative.
export default function LegalSeekOpinionLayout({ children }: { children: ReactNode }) {
  requireAnyRole(LEGAL_OPERATOR_ROLES, "/legal");
  return <>{children}</>;
}
