import type { ReactNode } from "react";
import { PermissionDenied } from "../../../../../_components/PermissionDenied";
import { getSessionRoles } from "@/lib/auth/roleGuard";
import { HR_STAFF_ROLES } from "@/lib/auth/workRoles";

/**
 * Defence-in-depth gate for recruitment sub-trees whose every backend route is
 * HR_ROLES = [hr_admin, hr_officer, super_admin] (see hrms recruitment/routes.ts GET /v1/hrms/applications/:id, POST .../hire and pii-reveal-routes.ts resume-link). Mirrors that set
 * exactly; the service remains the authority.
 */
export default function RecruitmentApplicationsLayout({ children }: { children: ReactNode }) {
  const roles = getSessionRoles();
  if (!roles.some((r) => HR_STAFF_ROLES.includes(r))) {
    return <PermissionDenied module="recruitment applications" requiredRoles={HR_STAFF_ROLES} backHref="/hr/recruitment" />;
  }
  return <>{children}</>;
}
