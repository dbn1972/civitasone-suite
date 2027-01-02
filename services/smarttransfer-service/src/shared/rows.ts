/**
 * Generic guarded row helpers shared by every lifecycle module: tenant-scoped by-id read, guarded status
 * transition (optimistic: UPDATE ... WHERE status IN (from)), jurisdiction-scoped list. RLS fences the tenant
 * underneath every one of these; the explicit tenant_id filter is defence in depth.
 */
import { and, eq, inArray, sql, desc, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { scopedRead, type ScopedTx } from "./db.js";
import { refuse } from "./handler.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type T = PgTable & Record<string, any>;

export async function getRow<R>(tx: ScopedTx, table: T, id: string, tenantId: string): Promise<R | null> {
  const rows = await tx.select().from(table).where(and(eq(table.id, id), eq(table.tenantId, tenantId))).limit(1);
  return (rows[0] as R | undefined) ?? null;
}

/** Like getRow but refuses NOT_FOUND (a deterministic 'rejected' command outcome). */
export async function mustGet<R>(tx: ScopedTx, table: T, id: string, tenantId: string, code: string): Promise<R> {
  const row = await getRow<R>(tx, table, id, tenantId);
  if (!row) throw refuse(code, { id });
  return row;
}

/** Guarded transition: only moves a row currently in one of `from`; refuses INVALID_STATE otherwise. */
export async function transition<R>(
  tx: ScopedTx,
  table: T,
  id: string,
  tenantId: string,
  actorId: string,
  from: readonly string[],
  set: Record<string, unknown>,
  code = "INVALID_STATE",
): Promise<R> {
  const rows = await tx
    .update(table)
    .set({ ...set, updatedAt: new Date(), updatedBy: actorId, version: sql`${table.version} + 1` })
    .where(and(eq(table.id, id), eq(table.tenantId, tenantId), inArray(table.status, [...from])))
    .returning();
  if (rows.length === 0) throw refuse(code, { id, expected: [...from] });
  return rows[0] as R;
}

function jurisdictionPredicate(table: T, ids: string[] | undefined): SQL | undefined {
  if (!ids || ids.length === 0) return undefined;
  return sql`(${table.jurisdictionUnitId} IS NULL OR ${inArray(table.jurisdictionUnitId, ids)})`;
}

export function inScope(row: { jurisdictionUnitId: string | null }, ids: string[] | undefined): boolean {
  if (!ids || ids.length === 0) return true;
  return row.jurisdictionUnitId == null || ids.includes(row.jurisdictionUnitId);
}

export async function readById<R extends { jurisdictionUnitId: string | null }>(
  table: T,
  id: string,
  tenantId: string,
  jurisdictionUnitIds: string[] | undefined,
): Promise<R | null> {
  const row = await scopedRead((tx) => getRow<R>(tx, table, id, tenantId));
  return row && inScope(row, jurisdictionUnitIds) ? row : null;
}

export async function listRows<R>(
  table: T,
  tenantId: string,
  opts: {
    status?: string | undefined;
    page?: number | undefined;
    pageSize?: number | undefined;
    jurisdictionUnitIds?: string[] | undefined;
    where?: SQL[] | undefined;
  } = {},
): Promise<{ rows: R[]; total: number }> {
  const page = opts.page ?? 1;
  const pageSize = opts.pageSize ?? 20;
  const conditions: SQL[] = [eq(table.tenantId, tenantId), ...(opts.where ?? [])];
  if (opts.status) conditions.push(eq(table.status, opts.status));
  const j = jurisdictionPredicate(table, opts.jurisdictionUnitIds);
  if (j) conditions.push(j);
  const rows = await scopedRead((tx) =>
    tx.select().from(table).where(and(...conditions)).orderBy(desc(table.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
  );
  const count = await scopedRead((tx) =>
    tx.select({ count: sql<number>`count(*)::int` }).from(table).where(and(...conditions)),
  );
  return { rows: rows as R[], total: count[0]?.count ?? 0 };
}
