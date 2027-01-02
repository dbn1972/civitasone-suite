/**
 * Role sets for the Payroll government-advances + employee-claims screens.
 *
 * Mirrors services/payroll-service/src/modules/{advances,claims}/routes.ts:
 *   PAYROLL_ROLES      = payroll_admin, payroll_officer, super_admin
 *   READER_ROLES       = PAYROLL_ROLES + hr_admin + employee   (employee is scoped to their own records)
 *   APPLY/SUBMIT_ROLES = PAYROLL_ROLES + employee
 *   TYPE/RULE admin    = payroll_admin, super_admin
 *
 * UI gating is a convenience only: payroll-service re-checks every call.
 * Claims reuse these sets (import from "../govt-advances/_roles").
 */
export const PAYROLL_STAFF_ROLES: readonly string[] = ["payroll_admin", "payroll_officer", "super_admin"];

/** May open the list / detail screens. An `employee` only ever sees their own records (server-scoped). */
export const GOVT_READ_ROLES: readonly string[] = [...PAYROLL_STAFF_ROLES, "hr_admin", "employee"];

/** May file a new advance / claim (an `employee` files for themselves only). */
export const GOVT_WRITE_ROLES: readonly string[] = [...PAYROLL_STAFF_ROLES, "employee"];

/** May sanction / verify / disburse / foreclose / record payment (payroll staff; still maker-checker). */
export const GOVT_DECIDER_ROLES: readonly string[] = PAYROLL_STAFF_ROLES;

/** May edit advance types and claim entitlement rules. */
export const GOVT_TYPE_ADMIN_ROLES: readonly string[] = ["payroll_admin", "super_admin"];

export function hasRole(sessionRoles: readonly string[], allowed: readonly string[]): boolean {
  return sessionRoles.some((r) => allowed.includes(r));
}

/** True for a session whose only payroll role is the self-service `employee` one. */
export function isSelfServiceOnly(sessionRoles: readonly string[]): boolean {
  return !hasRole(sessionRoles, PAYROLL_STAFF_ROLES) && !sessionRoles.includes("hr_admin");
}
