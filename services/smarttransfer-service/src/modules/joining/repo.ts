import { eq, type SQL } from "drizzle-orm";
import { joiningRecords, type JoiningRecordRow } from "../movement/schema.js";
import { listRows, readById } from "../../shared/rows.js";

export const findJoining = (id: string, tenantId: string, j: string[] | undefined) =>
  readById<JoiningRecordRow>(joiningRecords, id, tenantId, j);

export function listJoining(tenantId: string, q: { orderId?: string | undefined; status?: string | undefined; page?: number | undefined; pageSize?: number | undefined }, j: string[] | undefined) {
  const where: SQL[] = [];
  if (q.orderId) where.push(eq(joiningRecords.orderId, q.orderId));
  return listRows<JoiningRecordRow>(joiningRecords, tenantId, { status: q.status, page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}
