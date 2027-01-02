import { eq, asc, type SQL } from "drizzle-orm";
import { preferences, preferenceItems, draws, type PreferenceRow, type PreferenceItemRow, type DrawRow } from "../movement/schema.js";
import { listRows, readById } from "../../shared/rows.js";
import { scopedRead } from "../../shared/db.js";

export const findPreference = (id: string, tenantId: string, j: string[] | undefined) =>
  readById<PreferenceRow>(preferences, id, tenantId, j);

export async function preferenceItemsOf(preferenceId: string): Promise<PreferenceItemRow[]> {
  return scopedRead((tx) =>
    tx.select().from(preferenceItems).where(eq(preferenceItems.preferenceId, preferenceId)).orderBy(asc(preferenceItems.rank)),
  );
}

export function listPreferences(
  tenantId: string,
  q: { cycleId?: string | undefined; status?: string | undefined; page?: number | undefined; pageSize?: number | undefined },
  j: string[] | undefined,
) {
  const where: SQL[] = [];
  if (q.cycleId) where.push(eq(preferences.cycleId, q.cycleId));
  return listRows<PreferenceRow>(preferences, tenantId, { status: q.status, page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}

export const findDraw = (id: string, tenantId: string, j: string[] | undefined) => readById<DrawRow>(draws, id, tenantId, j);

export function listDraws(tenantId: string, q: { cycleId?: string | undefined; page?: number | undefined; pageSize?: number | undefined }, j: string[] | undefined) {
  const where: SQL[] = [];
  if (q.cycleId) where.push(eq(draws.cycleId, q.cycleId));
  return listRows<DrawRow>(draws, tenantId, { page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}
