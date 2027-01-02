import { eq, type SQL } from "drizzle-orm";
import { scenarios, runs, evidence, type ScenarioRow, type RunRow, type EvidenceRow } from "../movement/schema.js";
import { listRows, readById } from "../../shared/rows.js";
import { scopedRead } from "../../shared/db.js";

export const findScenario = (id: string, tenantId: string, j: string[] | undefined) => readById<ScenarioRow>(scenarios, id, tenantId, j);
export const findRun = (id: string, tenantId: string, j: string[] | undefined) => readById<RunRow>(runs, id, tenantId, j);

export function listScenarios(tenantId: string, q: { cycleId?: string | undefined; page?: number | undefined; pageSize?: number | undefined }, j: string[] | undefined) {
  const where: SQL[] = [];
  if (q.cycleId) where.push(eq(scenarios.cycleId, q.cycleId));
  return listRows<ScenarioRow>(scenarios, tenantId, { page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}

export function listRuns(tenantId: string, q: { cycleId?: string | undefined; status?: string | undefined; page?: number | undefined; pageSize?: number | undefined }, j: string[] | undefined) {
  const where: SQL[] = [];
  if (q.cycleId) where.push(eq(runs.cycleId, q.cycleId));
  return listRows<RunRow>(runs, tenantId, { status: q.status, page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}

export async function evidenceOfRun(runId: string): Promise<EvidenceRow[]> {
  return scopedRead((tx) => tx.select().from(evidence).where(eq(evidence.runId, runId)));
}
