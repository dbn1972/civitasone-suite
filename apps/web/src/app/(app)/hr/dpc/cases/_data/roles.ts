/** Lane-local roles for DPC + seniority; mirrors hrms-service seniority/dpc-routes.ts. */
export const DPC_READ_ROLES: readonly string[] = ["hr_admin", "hr_officer", "super_admin"];
export const DPC_MAKER_ROLES: readonly string[] = DPC_READ_ROLES;
export const DPC_DECIDE_ROLES: readonly string[] = ["hr_admin", "super_admin"];
