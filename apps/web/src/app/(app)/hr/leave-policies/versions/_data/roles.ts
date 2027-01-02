/**
 * Lane-local roles for effective-dated leave-policy versions. Mirrors hrms-service
 * leave/policy-version-routes.ts: ADMIN_ROLES propose + decide, READ_ROLES (admin + hr_officer) read.
 */
export const VERSION_DECIDE_ROLES: readonly string[] = ["hr_admin", "super_admin", "tenant_admin", "platform_admin"];
export const VERSION_PROPOSE_ROLES: readonly string[] = VERSION_DECIDE_ROLES;
export const VERSION_READ_ROLES: readonly string[] = [...VERSION_DECIDE_ROLES, "hr_officer"];
