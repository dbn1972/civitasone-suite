import { eq, type SQL } from "drizzle-orm";
import { assignments, type AssignmentRow } from "../movement/schema.js";
import { listRows, readById } from "../../shared/rows.js";

export const findAssignment = (id: string, tenantId: string, j: string[] | undefined) =>
  readById<AssignmentRow>(assignments, id, tenantId, j);

export function listAssignments(
  tenantId: string,
  q: { runId?: string | undefined; status?: string | undefined; page?: number | undefined; pageSize?: number | undefined },
  j: string[] | undefined,
) {
  const where: SQL[] = [];
  if (q.runId) where.push(eq(assignments.runId, q.runId));
  return listRows<AssignmentRow>(assignments, tenantId, { status: q.status, page: q.page, pageSize: q.pageSize, jurisdictionUnitIds: j, where });
}
