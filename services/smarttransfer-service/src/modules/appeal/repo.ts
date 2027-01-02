import { eq, type SQL } from "drizzle-orm";
import { appeals, type AppealRow } from "../movement/schema.js";
import { listRows, readById } from "../../shared/rows.js";

export const findAppeal = (id: string, tenantId: string, j: string[] | undefined) => readById<AppealRow>(appeals, id, tenantId, j);

export function listAppeals(tenantId: string, q: { orderId?: string | undefined; status?: string | undefined; page?: number | undefined; pageSize?: number | undefined }, j: string[] | undefined) {
  const where: SQL[] = [];
  if (q.orderId) where.push(eq(appeals.orderId, q.orderId));
  return listRows<AppealRow>(appeals, tenantId, { status: q.status, page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}
