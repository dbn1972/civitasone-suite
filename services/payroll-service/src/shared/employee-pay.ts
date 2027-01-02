/**
 * Server-side read of an employee's basic pay and 7th-CPC pay level from the HRMS payroll-input feed, so a
 * limit or entitlement is never computed from a figure the caller typed. Fails CLOSED on an unreachable HRMS.
 */
import { HttpError } from "./context.js";
import { fetchPayrollInput, HrmsUnavailableError } from "./hrms-client.js";

export interface EmployeePay { found: boolean; basicPayMinor: bigint | null; payLevel: number | null }

export async function resolveEmployeePay(tenantId: string, employeeId: string, period: string): Promise<EmployeePay> {
  let input;
  try {
    input = await fetchPayrollInput(tenantId, period);
  } catch (err) {
    if (err instanceof HrmsUnavailableError) throw new HttpError(502, "HRMS_UNAVAILABLE", "cannot read the employee's pay: HRMS is unreachable");
    throw err;
  }
  const emp = input.employees.find((e) => e.id === employeeId);
  if (!emp) return { found: false, basicPayMinor: null, payLevel: null };
  const extra = emp as { payLevel?: unknown };
  const level = typeof extra.payLevel === "number" && Number.isInteger(extra.payLevel) && extra.payLevel >= 1 && extra.payLevel <= 18 ? extra.payLevel : null;
  return { found: true, basicPayMinor: /^\d+$/.test(String(emp.basicMinor)) ? BigInt(String(emp.basicMinor)) : null, payLevel: level };
}
