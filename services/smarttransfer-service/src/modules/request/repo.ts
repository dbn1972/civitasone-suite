import { eq, type SQL } from "drizzle-orm";
import { requests, cycles, type RequestRow, type CycleRow } from "../movement/schema.js";
import { listRows, readById } from "../../shared/rows.js";

export const findRequest = (id: string, tenantId: string, j: string[] | undefined) =>
  readById<RequestRow>(requests, id, tenantId, j);

export function listRequests(
  tenantId: string,
  q: { status?: string | undefined; cycleId?: string | undefined; employeeId?: string | undefined; page?: number | undefined; pageSize?: number | undefined },
  j: string[] | undefined,
) {
  const where: SQL[] = [];
  if (q.cycleId) where.push(eq(requests.cycleId, q.cycleId));
  if (q.employeeId) where.push(eq(requests.employeeId, q.employeeId));
  return listRows<RequestRow>(requests, tenantId, { status: q.status, page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}

export type { RequestRow, CycleRow };
export { cycles };
