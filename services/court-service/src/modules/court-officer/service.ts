/**
 * court-officer service — transactional building blocks other modules (case-allocation §16,
 * cause-list §17.2, hearing calendar §18 — DEFERRED wave) call INSIDE their own consumer/read
 * transaction, plus the config-driven designation resolver shared by commands and consumers.
 */
import { effectiveAllowed } from "../config-registry/domain.js";
import * as configRepo from "../config-registry/repo.js";
import * as repo from "./repo.js";
import { DEFAULT_OFFICER_DESIGNATIONS, OFFICER_DESIGNATION_NAMESPACE, resolveHolders, type Holder } from "./domain.js";

/** The tenant's effective designation set: its `officer_designation` config when any, else the §8.1 fallback. */
export async function resolveDesignationsTx(tx: repo.Writer, tenantId: string): Promise<Set<string>> {
  const configured = await configRepo.listActiveKeys(tx, tenantId, OFFICER_DESIGNATION_NAMESPACE);
  return effectiveAllowed(configured, DEFAULT_OFFICER_DESIGNATIONS);
}

export type CourtHolder = Holder<repo.AssignmentRow> & { officer: repo.HolderRow["officer"] };

/** Who holds `courtId` on `asOf` (ISO date), each flagged with covering substitutes. Nested-tx safe. */
export async function currentHoldersTx(
  tx: repo.Writer, tenantId: string, courtId: string, asOf: string,
  f: { designation?: string | undefined; assignmentType?: string | undefined } = {},
): Promise<CourtHolder[]> {
  const rows = await repo.listHoldersTx(tx, tenantId, courtId, asOf, f);
  const byId = new Map(rows.map((r) => [r.assignment.id, r.officer]));
  // substitutes are resolved against the UNFILTERED active set so a designation/type filter cannot hide cover
  const all = f.designation || f.assignmentType ? await repo.listHoldersTx(tx, tenantId, courtId, asOf) : rows;
  const covered = new Map(resolveHolders(all.map((r) => r.assignment), asOf).map((h) => [h.id, h]));
  return rows.map((r) => ({ ...covered.get(r.assignment.id)!, officer: byId.get(r.assignment.id)! }));
}
