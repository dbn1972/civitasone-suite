import { eq, type SQL } from "drizzle-orm";
import { relievingRecords, type RelievingRecordRow } from "../movement/schema.js";
import { listRows, readById } from "../../shared/rows.js";

export const findRelieving = (id: string, tenantId: string, j: string[] | undefined) =>
  readById<RelievingRecordRow>(relievingRecords, id, tenantId, j);

export function listRelieving(tenantId: string, q: { orderId?: string | undefined; status?: string | undefined; page?: number | undefined; pageSize?: number | undefined }, j: string[] | undefined) {
  const where: SQL[] = [];
  if (q.orderId) where.push(eq(relievingRecords.orderId, q.orderId));
  return listRows<RelievingRecordRow>(relievingRecords, tenantId, { status: q.status, page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}
