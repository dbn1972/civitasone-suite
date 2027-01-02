/** Lane-local roles for pension; mirrors hrms-service pension/case-routes.ts (MAKER / CHECKER / READ). */
export const PENSION_READ_ROLES: readonly string[] = ["hr_admin", "hr_officer", "super_admin", "finance_officer", "payroll_admin"];
export const PENSION_MAKER_ROLES: readonly string[] = ["hr_admin", "hr_officer", "super_admin"];
export const PENSION_DECIDE_ROLES: readonly string[] = ["hr_admin", "super_admin", "finance_officer"];
