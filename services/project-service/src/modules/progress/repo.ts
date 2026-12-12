import { eq, and, desc, sql } from "drizzle-orm";
import { db } from "../../shared/db.js";
import {
  projectPhysicalProgress, projectFinancialProgress, projectDprs,
  type PhysicalProgressInsert, type DprInsert,
} from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function insertPhysicalProgress(tx: Writer, row: PhysicalProgressInsert): Promise<void> {
  await tx.insert(projectPhysicalProgress).values(row);
}

export async function listPhysicalProgressByProject(projectId: string, tenantId: string, limit = 500): Promise<(typeof projectPhysicalProgress.$inferSelect)[]> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  return db.transaction((tx) => tx.select().from(projectPhysicalProgress)
    .where(and(eq(projectPhysicalProgress.projectId, projectId), eq(projectPhysicalProgress.tenantId, tenantId)))
    .orderBy(desc(projectPhysicalProgress.periodDate))
    .limit(limit));
}

export async function insertFinancialProgress(tx: Writer, row: typeof projectFinancialProgress.$inferInsert): Promise<void> {
  await tx.insert(projectFinancialProgress).values(row);
}

export async function listFinancialProgressByProject(projectId: string, tenantId: string, limit = 500): Promise<(typeof projectFinancialProgress.$inferSelect)[]> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  return db.transaction((tx) => tx.select().from(projectFinancialProgress)
    .where(and(eq(projectFinancialProgress.projectId, projectId), eq(projectFinancialProgress.tenantId, tenantId)))
    .orderBy(desc(projectFinancialProgress.periodDate))
    .limit(limit));
}

export async function findDprByProjectAndDate(projectId: string, dprDate: string, tenantId: string): Promise<(typeof projectDprs.$inferSelect) | null> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  const rows = await db.transaction((tx) => tx.select().from(projectDprs)
    .where(and(
      eq(projectDprs.projectId, projectId),
      eq(projectDprs.dprDate, dprDate),
      eq(projectDprs.tenantId, tenantId),
    ))
    .limit(1));
  return rows[0] ?? null;
}

export async function insertDpr(tx: Writer, row: DprInsert): Promise<void> {
  await tx.insert(projectDprs).values(row);
}

/**
 * GAP-PROJECTS-DPR-TRACKING-01 — tenant-scoped read of a single DPR through a
 * caller-supplied transaction handle (same TX-001 reasoning as board-intake's
 * findByIdTx: a bare db.transaction() nested inside an already-open consumer
 * transaction can deadlock the pool). Used by the transition consumer.
 */
/** DEF-56: tenant-scoped single-DPR read for the command's synchronous guard. */
export async function findDprById(dprId: string, projectId: string, tenantId: string): Promise<(typeof projectDprs.$inferSelect) | null> {
  return db.transaction((tx) => findDprByIdTx(tx, dprId, projectId, tenantId));
}

export async function findDprByIdTx(
  tx: Writer, dprId: string, projectId: string, tenantId: string,
): Promise<(typeof projectDprs.$inferSelect) | null> {
  const rows = await tx.select().from(projectDprs)
    .where(and(
      eq(projectDprs.id, dprId),
      eq(projectDprs.projectId, projectId),
      eq(projectDprs.tenantId, tenantId),
    ))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * GAP-PROJECTS-DPR-TRACKING-01 — move a DPR to a new status, guarded by BOTH
 * the required source status and an optimistic version check, so a concurrent
 * review cannot double-transition. Returns the number of rows updated (0 means
 * the DPR was no longer in `fromStatus` or the version moved).
 */
export async function transitionDprTx(
  tx: Writer,
  dprId: string,
  tenantId: string,
  fromStatus: string,
  toStatus: string,
  reviewedBy: string,
  reviewReason: string | null,
  expectedVersion: number,
): Promise<number> {
  const res = await tx.update(projectDprs)
    .set({
      status: toStatus,
      reviewedBy,
      reviewedAt: new Date(),
      reviewReason,
      updatedBy: reviewedBy,
      version: sql`${projectDprs.version} + 1`,
      updatedAt: new Date(),
    })
    .where(and(
      eq(projectDprs.id, dprId),
      eq(projectDprs.tenantId, tenantId),
      eq(projectDprs.status, fromStatus),
      eq(projectDprs.version, expectedVersion),
    ));
  return (res as { rowCount?: number }).rowCount ?? 0;
}

export async function listDprsByProject(projectId: string, tenantId: string, limit = 500): Promise<(typeof projectDprs.$inferSelect)[]> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  return db.transaction((tx) => tx.select().from(projectDprs)
    .where(and(eq(projectDprs.projectId, projectId), eq(projectDprs.tenantId, tenantId)))
    .orderBy(desc(projectDprs.dprDate))
    .limit(limit));
}

// P0-1 aggregation helpers (run inside the recording tx).

// Latest cumulative physical % for a project (by most recent period, then most recent insert).
export async function latestCumulativePctTx(tx: Writer, projectId: string, tenantId: string): Promise<string | null> {
  const rows = await (tx as typeof db).select({ cumulativePct: projectPhysicalProgress.cumulativePct })
    .from(projectPhysicalProgress)
    .where(and(eq(projectPhysicalProgress.projectId, projectId), eq(projectPhysicalProgress.tenantId, tenantId)))
    .orderBy(desc(projectPhysicalProgress.periodDate), desc(projectPhysicalProgress.createdAt))
    .limit(1);
  return rows[0]?.cumulativePct ?? null;
}

// Total expenditure (paise) for a project — bigint sum, no Number() coercion.
export async function totalExpenditureMinorTx(tx: Writer, projectId: string, tenantId: string): Promise<bigint> {
  const rows = await (tx as typeof db).select({
    total: sql<string>`coalesce(sum(${projectFinancialProgress.expenditureMinor}), 0)::text`,
  })
    .from(projectFinancialProgress)
    .where(and(eq(projectFinancialProgress.projectId, projectId), eq(projectFinancialProgress.tenantId, tenantId)));
  return BigInt(rows[0]?.total ?? "0");
}
