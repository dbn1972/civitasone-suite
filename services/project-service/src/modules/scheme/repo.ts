import { eq, and, sql, inArray } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { projectProjects } from "../project/schema.js";
import {
  projectSchemes, projectSchemeComponents, projectFundReleases,
  type SchemeRow, type SchemeInsert, type ComponentRow, type ComponentInsert,
  type FundReleaseRow, type FundReleaseInsert,
} from "./schema.js";

export type Writer = Pick<typeof db, "insert" | "update" | "select">;

export async function findSchemeById(id: string, tenantId: string): Promise<SchemeRow | null> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  const rows = await db.transaction((tx) => tx.select().from(projectSchemes)
    .where(and(eq(projectSchemes.id, id), eq(projectSchemes.tenantId, tenantId))).limit(1));
  return rows[0] ?? null;
}

/**
 * PERF-019 batch loader: fetches N schemes in ONE query instead of one query
 * per id (see project/queries.ts::listProjectSummaries for the calling
 * pattern this exists to support — mirrors PERF-005 tranche 1's
 * findApplicationsByIds/findBeneficiariesByIds pattern in grant-service).
 */
export async function findSchemesByIds(ids: string[], tenantId: string): Promise<SchemeRow[]> {
  if (ids.length === 0) return [];
  return db.transaction((tx) => tx.select().from(projectSchemes)
    .where(and(inArray(projectSchemes.id, ids), eq(projectSchemes.tenantId, tenantId))));
}

export async function findSchemeByIdTx(tx: Writer, id: string, tenantId: string): Promise<SchemeRow | null> {
  const rows = await (tx as typeof db).select().from(projectSchemes)
    .where(and(eq(projectSchemes.id, id), eq(projectSchemes.tenantId, tenantId))).limit(1);
  return rows[0] ?? null;
}

export async function insertScheme(tx: Writer, row: SchemeInsert): Promise<void> {
  await tx.insert(projectSchemes).values(row);
}

export async function findComponentByIdTx(tx: Writer, id: string, tenantId: string): Promise<ComponentRow | null> {
  const rows = await (tx as typeof db).select().from(projectSchemeComponents)
    .where(and(eq(projectSchemeComponents.id, id), eq(projectSchemeComponents.tenantId, tenantId))).limit(1);
  return rows[0] ?? null;
}

// P1-4: pessimistic row lock for the allocation read-modify-write inside the tx.
export async function lockComponentByIdTx(tx: Writer, id: string, tenantId: string): Promise<ComponentRow | null> {
  const rows = await (tx as typeof db).select().from(projectSchemeComponents)
    .where(and(eq(projectSchemeComponents.id, id), eq(projectSchemeComponents.tenantId, tenantId)))
    .limit(1).for("update");
  return rows[0] ?? null;
}

export async function insertComponent(tx: Writer, row: ComponentInsert): Promise<void> {
  await tx.insert(projectSchemeComponents).values(row);
}

export async function listComponentsByScheme(schemeId: string, tenantId: string, limit = 500): Promise<ComponentRow[]> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  return db.transaction((tx) => tx.select().from(projectSchemeComponents)
    .where(and(eq(projectSchemeComponents.schemeId, schemeId), eq(projectSchemeComponents.tenantId, tenantId)))
    .limit(limit));
}

export async function updateComponentReleasedTx(tx: Writer, id: string, delta: bigint, currentVersion: number): Promise<void> {
  const existing = await (tx as typeof db).select().from(projectSchemeComponents).where(eq(projectSchemeComponents.id, id)).limit(1);
  const row = existing[0];
  if (!row) throw new Error(`component ${id} not found`);
  const newReleased = (row.releasedMinor ?? 0n) + delta;
  await tx.update(projectSchemeComponents).set({ releasedMinor: newReleased, updatedAt: new Date(), version: currentVersion + 1 })
    .where(eq(projectSchemeComponents.id, id));
}

// P0-5 rollups: atomic bigint increments (no Number() on paise).
export async function incrementComponentReleasedTx(tx: Writer, id: string, delta: bigint): Promise<void> {
  await tx.update(projectSchemeComponents)
    .set({
      releasedMinor: sql`${projectSchemeComponents.releasedMinor} + ${delta}`,
      updatedAt: new Date(),
      version: sql`${projectSchemeComponents.version} + 1`,
    })
    .where(eq(projectSchemeComponents.id, id));
}

export async function incrementComponentUtilisedTx(tx: Writer, id: string, delta: bigint): Promise<void> {
  await tx.update(projectSchemeComponents)
    .set({
      utilisedMinor: sql`${projectSchemeComponents.utilisedMinor} + ${delta}`,
      updatedAt: new Date(),
      version: sql`${projectSchemeComponents.version} + 1`,
    })
    .where(eq(projectSchemeComponents.id, id));
}

export async function incrementSchemeReleasedTx(tx: Writer, id: string, delta: bigint): Promise<void> {
  await tx.update(projectSchemes)
    .set({
      releasedMinor: sql`${projectSchemes.releasedMinor} + ${delta}`,
      updatedAt: new Date(),
      version: sql`${projectSchemes.version} + 1`,
    })
    .where(eq(projectSchemes.id, id));
}

export async function incrementSchemeUtilisedTx(tx: Writer, id: string, delta: bigint): Promise<void> {
  await tx.update(projectSchemes)
    .set({
      utilisedMinor: sql`${projectSchemes.utilisedMinor} + ${delta}`,
      updatedAt: new Date(),
      version: sql`${projectSchemes.version} + 1`,
    })
    .where(eq(projectSchemes.id, id));
}

export async function findFundReleaseByIdTx(tx: Writer, id: string, tenantId: string): Promise<FundReleaseRow | null> {
  const rows = await (tx as typeof db).select().from(projectFundReleases)
    .where(and(eq(projectFundReleases.id, id), eq(projectFundReleases.tenantId, tenantId))).limit(1);
  return rows[0] ?? null;
}

/**
 * GAP2-PROJECTS-FUND-RELEASES-07: command-side (pre-publish) read of a fund
 * release so the HTTP command can enforce separation of duties synchronously
 * (the actor who created the release may not disburse it). Wrapped in
 * db.transaction() so wrapWithTenantGuc injects app.tenant_id before the read.
 */
export async function findFundReleaseById(id: string, tenantId: string): Promise<FundReleaseRow | null> {
  const rows = await db.transaction((tx) => tx.select().from(projectFundReleases)
    .where(and(eq(projectFundReleases.id, id), eq(projectFundReleases.tenantId, tenantId))).limit(1));
  return rows[0] ?? null;
}

export async function insertFundRelease(tx: Writer, row: FundReleaseInsert): Promise<void> {
  await tx.insert(projectFundReleases).values(row);
}

export async function updateFundReleaseTx(tx: Writer, id: string, patch: Partial<FundReleaseInsert>): Promise<void> {
  await tx.update(projectFundReleases).set({ ...patch, updatedAt: new Date() }).where(eq(projectFundReleases.id, id));
}

/**
 * DEF-28: atomic maker-checker transition. A CONDITIONAL update (status must still be
 * 'pending') so exactly one of any set of concurrent approve/return attempts wins.
 * Returns true only if THIS call changed the row; callers must perform every side
 * effect (allocation give-back, event) only when it returns true.
 */
export async function decidePendingFundReleaseTx(
  tx: Writer, id: string, tenantId: string, patch: Partial<FundReleaseInsert>,
): Promise<boolean> {
  const rows = await tx.update(projectFundReleases)
    .set({ ...patch, updatedAt: new Date(), version: sql`${projectFundReleases.version} + 1` })
    .where(and(eq(projectFundReleases.id, id), eq(projectFundReleases.tenantId, tenantId), eq(projectFundReleases.status, "pending")))
    .returning({ id: projectFundReleases.id });
  return rows.length === 1;
}

export async function listFundReleasesByScheme(schemeId: string, tenantId: string, limit = 500): Promise<FundReleaseRow[]> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  return db.transaction((tx) => tx.select().from(projectFundReleases)
    .where(and(eq(projectFundReleases.schemeId, schemeId), eq(projectFundReleases.tenantId, tenantId)))
    .limit(limit));
}

export async function listFundReleasesByTenant(tenantId: string, limit: number): Promise<FundReleaseRow[]> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  return db.transaction((tx) => tx.select().from(projectFundReleases).where(eq(projectFundReleases.tenantId, tenantId)).limit(limit));
}

export async function listSchemesByTenant(tenantId: string, limit: number): Promise<SchemeRow[]> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  return db.transaction((tx) => tx.select().from(projectSchemes).where(eq(projectSchemes.tenantId, tenantId)).limit(limit));
}

export async function countProjectsByScheme(schemeId: string, tenantId: string): Promise<number> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  const [row] = await db.transaction((tx) => tx
    .select({ count: sql<number>`count(*)::int` })
    .from(projectProjects)
    .where(and(eq(projectProjects.schemeId, schemeId), eq(projectProjects.tenantId, tenantId))));
  return row?.count ?? 0;
}

export type SchemeProjectRow = {
  id: string;
  code: string;
  name: string;
  status: string;
  dprCostMinor: bigint;
};

/**
 * COMP-016: sibling to countProjectsByScheme above (same schemeId+tenantId
 * where-clause on projectProjects) but returns the rows a scheme-detail page
 * actually renders instead of just their count. dprCostMinor is the same
 * "budget" column project/queries.ts::listProjectSummaries maps a project's
 * own totalBudget from — kept in minor units (not run through
 * minorToAmount()) so the caller can send it straight through as a string,
 * same convention as getSchemeDetail's own money fields.
 */
export async function listProjectsByScheme(schemeId: string, tenantId: string, limit = 100): Promise<SchemeProjectRow[]> {
  // Wrapped in db.transaction() so wrapWithTenantGuc injects app.tenant_id
  // before this read — a bare db.select() runs with no RLS GUC set.
  return db.transaction((tx) => tx
    .select({
      id: projectProjects.id,
      code: projectProjects.code,
      name: projectProjects.name,
      status: projectProjects.status,
      dprCostMinor: projectProjects.dprCostMinor,
    })
    .from(projectProjects)
    .where(and(eq(projectProjects.schemeId, schemeId), eq(projectProjects.tenantId, tenantId)))
    .limit(limit));
}

/**
 * PERF-019 batch loader: was one COUNT query per scheme (N+1, in
 * scheme/queries.ts::listSchemeSummaries). Now a single grouped-count query
 * across all scheme ids, mirroring PERF-005 tranche 1's ai-fraud/routes.ts
 * ghost-employee fix (SQL COUNT/GROUP BY instead of fetched-then-counted).
 * Returns a Map keyed by schemeId; a scheme with 0 projects is simply absent
 * — callers should default to 0 on a miss.
 */
export async function countProjectsBySchemeIds(schemeIds: string[], tenantId: string): Promise<Map<string, number>> {
  const byScheme = new Map<string, number>();
  if (schemeIds.length === 0) return byScheme;
  const rows = await db.transaction((tx) => tx
    .select({ schemeId: projectProjects.schemeId, count: sql<number>`count(*)::int` })
    .from(projectProjects)
    .where(and(inArray(projectProjects.schemeId, schemeIds), eq(projectProjects.tenantId, tenantId)))
    .groupBy(projectProjects.schemeId));
  for (const row of rows) {
    if (row.schemeId) byScheme.set(row.schemeId, row.count);
  }
  return byScheme;
}
