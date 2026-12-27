import { eq, and, desc, sql } from "drizzle-orm";
import { assetAssets } from "../register/schema.js";
import { db, scopedRead } from "../../shared/db.js";
import {
  assetMaintenancePlans, assetWorkOrders, assetMeterReadings,
  type MaintenancePlanInsert, type WorkOrderInsert, type WorkOrderRow, type MeterReadingInsert,
} from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function insertMaintenancePlan(tx: Writer, row: MaintenancePlanInsert): Promise<void> {
  await tx.insert(assetMaintenancePlans).values(row);
}

export async function insertMeterReading(tx: Writer, row: MeterReadingInsert): Promise<void> {
  await tx.insert(assetMeterReadings).values(row);
}

export async function insertWorkOrder(tx: Writer, row: WorkOrderInsert): Promise<void> {
  await tx.insert(assetWorkOrders).values(row);
}

/**
 * GAP-ASSETS-MAINTENANCE-NEW-06: the open work order (if any) already raised for this
 * asset + type. A second one is a duplicate; uq_work_orders_one_open_per_asset_type
 * (migration 0036) is the race-safe backstop for the route's pre-check.
 */
export async function findOpenWorkOrderByAssetType(tenantId: string, assetId: string, type: string): Promise<{ id: string } | null> {
  const rows = await scopedRead((tx) => tx.select({ id: assetWorkOrders.id }).from(assetWorkOrders)
    .where(and(eq(assetWorkOrders.tenantId, tenantId), eq(assetWorkOrders.assetId, assetId),
      eq(assetWorkOrders.maintenanceType, type), eq(assetWorkOrders.status, "open"))).limit(1));
  return rows[0] ?? null;
}

export async function findWorkOrderById(id: string, tenantId: string): Promise<WorkOrderRow | null> {
  // scopedRead() so wrapWithTenantGuc injects app.tenant_id before this
  // read — a bare db.select() runs with no RLS GUC set.
  const rows = await scopedRead((tx) => tx.select().from(assetWorkOrders).where(and(eq(assetWorkOrders.id, id), eq(assetWorkOrders.tenantId, tenantId))).limit(1));
  return rows[0] ?? null;
}

/**
 * Tx-scoped variant of findWorkOrderById -- see findAssetByIdTx in
 * register/repo.ts for the full rationale (section 1 of the
 * production-readiness-audit skill).
 */
export async function findWorkOrderByIdTx(tx: Writer, id: string, tenantId: string): Promise<WorkOrderRow | null> {
  const rows = await tx.select().from(assetWorkOrders).where(and(eq(assetWorkOrders.id, id), eq(assetWorkOrders.tenantId, tenantId))).limit(1);
  return rows[0] ?? null;
}

export async function completeWorkOrder(tx: Writer, id: string, tenantId: string, completedDate: string, costMinor: bigint, actorId: string): Promise<boolean> {
  // Conditional on status='open' so two concurrent completions cannot both succeed: under READ COMMITTED
  // both transactions may read 'open', but the second UPDATE blocks on the row lock and then matches 0 rows
  // once the first has committed 'completed'. The boolean tells the consumer whether it actually completed
  // the order and so whether to post the GL maintenance journal -- the loser of the race must not re-post.
  const updated = await (tx as typeof db).update(assetWorkOrders)
    .set({ status: "completed", completedDate, costMinor, updatedAt: new Date(), updatedBy: actorId, version: sql`${assetWorkOrders.version} + 1` })
    .where(and(eq(assetWorkOrders.id, id), eq(assetWorkOrders.tenantId, tenantId), eq(assetWorkOrders.status, "open")))
    .returning({ id: assetWorkOrders.id });
  return updated.length > 0;
}

// GAP-ASSETS-MAINTENANCE-02/-04: the queue (GET /maintenance) and the per-asset
// history (GET /assets/:id/maintenance) read the SAME table and return the SAME
// shape — the work-order row plus the asset's code/name (left join, tenant-matched)
// so the UI shows a real asset code instead of a truncated UUID.
const workOrderWithAsset = {
  wo: assetWorkOrders,
  assetCode: assetAssets.code,
  assetName: assetAssets.name,
};

export function withAssetLabel(r: { wo: WorkOrderRow; assetCode: string | null; assetName: string | null }) {
  return { ...r.wo, assetCode: r.assetCode, assetName: r.assetName };
}

export async function listMaintenanceByAsset(tenantId: string, assetId: string, limit = 500) {
  // scopedRead() so wrapWithTenantGuc injects app.tenant_id before this
  // read — a bare db.select() runs with no RLS GUC set.
  const rows = await scopedRead((tx) => tx.select(workOrderWithAsset).from(assetWorkOrders)
    .leftJoin(assetAssets, and(eq(assetAssets.id, assetWorkOrders.assetId), eq(assetAssets.tenantId, assetWorkOrders.tenantId)))
    .where(and(eq(assetWorkOrders.tenantId, tenantId), eq(assetWorkOrders.assetId, assetId)))
    .limit(limit));
  return rows.map(withAssetLabel);
}

export async function listMaintenanceByTenant(tenantId: string, opts?: { limit?: number; offset?: number }) {
  // scopedRead() so wrapWithTenantGuc injects app.tenant_id before this
  // read — a bare db.select() runs with no RLS GUC set.
  const rows = await scopedRead((tx) => tx.select(workOrderWithAsset).from(assetWorkOrders)
    .leftJoin(assetAssets, and(eq(assetAssets.id, assetWorkOrders.assetId), eq(assetAssets.tenantId, assetWorkOrders.tenantId)))
    .where(eq(assetWorkOrders.tenantId, tenantId))
    .orderBy(desc(assetWorkOrders.scheduledDate), desc(assetWorkOrders.id))
    .limit(opts?.limit ?? 50)
    .offset(opts?.offset ?? 0));
  return rows.map(withAssetLabel);
}

export async function listMaintenancePlans(tenantId: string, opts?: { assetId?: string }) {
  const conditions: ReturnType<typeof eq>[] = [eq(assetMaintenancePlans.tenantId, tenantId)];
  if (opts?.assetId) conditions.push(eq(assetMaintenancePlans.assetId, opts.assetId));
  return scopedRead((tx) => tx.select().from(assetMaintenancePlans).where(and(...conditions)));
}
