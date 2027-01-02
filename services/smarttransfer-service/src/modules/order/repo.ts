import { eq, sql, type SQL } from "drizzle-orm";
import { orders, orderSequences, type OrderRow } from "../movement/schema.js";
import { listRows, readById } from "../../shared/rows.js";
import type { ScopedTx } from "../../shared/db.js";

export const findOrder = (id: string, tenantId: string, j: string[] | undefined) => readById<OrderRow>(orders, id, tenantId, j);

export function listOrders(
  tenantId: string,
  q: { status?: string | undefined; employeeId?: string | undefined; page?: number | undefined; pageSize?: number | undefined },
  j: string[] | undefined,
) {
  const where: SQL[] = [];
  if (q.employeeId) where.push(eq(orders.employeeId, q.employeeId));
  return listRows<OrderRow>(orders, tenantId, { status: q.status, page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}

/** Atomically take the next value of a per-(tenant, scope) counter, inside the caller's transaction. */
export async function nextSequence(tx: ScopedTx, tenantId: string, scope: string): Promise<number> {
  const rows = await tx
    .insert(orderSequences)
    .values({ tenantId, scope, lastValue: 1 })
    .onConflictDoUpdate({
      target: [orderSequences.tenantId, orderSequences.scope],
      set: { lastValue: sql`${orderSequences.lastValue} + 1`, updatedAt: new Date() },
    })
    .returning({ v: orderSequences.lastValue });
  return (rows[0] as { v: number }).v;
}
