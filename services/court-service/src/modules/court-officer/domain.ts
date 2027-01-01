/**
 * court-officer pure domain (§8.1 roles, §8.2 mapping with history, §41 audit, §47 externalised rules).
 *
 * Deterministic, I/O-free, LLM-free. Dates are DATE-ONLY YYYY-MM-DD strings (ISO strings compare
 * lexicographically), so the as-of maths is timezone-free; "today" is never read here.
 *
 * Designations are DATA, not a TS enum (§47): the tenant's `officer_designation` config namespace
 * is authoritative when configured; DEFAULT_OFFICER_DESIGNATIONS (the §8.1 role list) is only the
 * documented fallback, exactly like the other config-driven enumerations (effectiveAllowed).
 */
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import { isValidIsoDate } from "../working-calendar/domain.js";

export { isValidIsoDate };

/** config-registry namespace holding the tenant's officer designation master. */
export const OFFICER_DESIGNATION_NAMESPACE = "officer_designation";

/** §8.1 role list — FALLBACK only, used when the tenant configured no `officer_designation` entries. */
export const DEFAULT_OFFICER_DESIGNATIONS: readonly string[] = [
  "presiding_officer", "judge", "judicial_officer",
  "collector", "additional_collector", "sdm", "tehsildar", "naib_tehsildar",
  "member", "chairperson",
  "court_reader", "court_clerk", "filing_clerk",
  "nazir", "record_keeper", "bench_assistant", "stenographer", "process_server",
  "legal_officer", "court_manager", "system_administrator",
];

/** Structural lifecycle kinds of a mapping record (not business vocabulary). */
export const ASSIGNMENT_TYPES = ["regular", "additional_charge", "substitute", "delegation"] as const;
export type AssignmentType = typeof ASSIGNMENT_TYPES[number];
export const END_REASONS = ["ended", "transferred"] as const;
export type EndReason = typeof END_REASONS[number];
export const OFFICER_STATUSES = ["active", "inactive"] as const;

export type OfficerRuleCode =
  | "OFFICER_INVALID" | "OFFICER_INVALID_DESIGNATION" | "OFFICER_NOT_ACTIVE"
  | "ASSIGNMENT_CONFLICT" | "ASSIGNMENT_ALREADY_ENDED" | "ASSIGNMENT_INVALID";

/** A business-rule violation; commands map it to an HTTP error, consumers to NonRetryableError. */
export class OfficerRuleError extends Error {
  constructor(readonly code: OfficerRuleCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "OfficerRuleError";
  }
}

export const normalizeOfficerCode = (code: string): string => code.trim().toLowerCase();

export function deriveOfficerId(tenantId: string, officerCode: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:officer:${normalizeOfficerCode(officerCode)}`);
}

export function deriveAssignmentId(
  tenantId: string,
  k: { officerId: string; courtId: string; designation: string; assignmentType: string; effectiveFrom: string },
): string {
  return deterministicId(COURT_NAMESPACE,
    `${tenantId}:officer-assignment:${k.officerId}:${k.courtId}:${k.designation}:${k.assignmentType}:${k.effectiveFrom}`);
}

function toUtcMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}
export function addDaysIso(iso: string, days: number): string {
  return new Date(toUtcMs(iso) + days * 86_400_000).toISOString().slice(0, 10);
}

// ─── Assignment shape used by the pure rules ───────────────────────────────────

export type AssignmentLike = {
  id: string;
  officerId: string;
  courtId: string;
  designation: string;
  assignmentType: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  endedAt?: Date | string | null;
  substituteForAssignmentId?: string | null;
};

/** Inclusive-period membership: effective_from <= date AND (effective_to IS NULL OR effective_to >= date). */
export function isActiveOn(a: Pick<AssignmentLike, "effectiveFrom" | "effectiveTo">, asOf: string): boolean {
  return a.effectiveFrom <= asOf && (a.effectiveTo === null || a.effectiveTo >= asOf);
}

/** Do two inclusive [from, to] periods (to = null → open-ended) share at least one day? */
export function periodsOverlap(
  aFrom: string, aTo: string | null, bFrom: string, bTo: string | null,
): boolean {
  return aFrom <= (bTo ?? "9999-12-31") && bFrom <= (aTo ?? "9999-12-31");
}

/** An assignment that has not been explicitly ended and whose period has not lapsed before `today`. */
export function isOpen(a: Pick<AssignmentLike, "effectiveTo" | "endedAt">, today: string): boolean {
  return !a.endedAt && (a.effectiveTo === null || a.effectiveTo >= today);
}

export function assertPeriod(from: string, to: string | null | undefined, label = "effective period"): void {
  if (!isValidIsoDate(from)) throw new OfficerRuleError("ASSIGNMENT_INVALID", `${label}: bad effectiveFrom '${from}'`);
  if (to != null) {
    if (!isValidIsoDate(to)) throw new OfficerRuleError("ASSIGNMENT_INVALID", `${label}: bad effectiveTo '${to}'`);
    if (to < from) throw new OfficerRuleError("ASSIGNMENT_INVALID", `${label}: effectiveTo must not precede effectiveFrom`);
  }
}

/** Designation must belong to the tenant's configured set (or the §8.1 fallback when none configured). */
export function assertDesignationAllowed(designation: string, allowed: ReadonlySet<string>): void {
  if (!allowed.has(designation)) {
    throw new OfficerRuleError("OFFICER_INVALID_DESIGNATION",
      `designation '${designation}' is not in the tenant's officer_designation master`);
  }
}

/** The officer must be active and the requested period must sit inside the officer's active period. */
export function assertOfficerAssignable(
  o: { status: string; activeFrom: string | null; activeTo: string | null },
  from: string, to: string | null,
): void {
  if (o.status !== "active") throw new OfficerRuleError("OFFICER_NOT_ACTIVE", "officer is deactivated");
  if (o.activeFrom && from < o.activeFrom) {
    throw new OfficerRuleError("ASSIGNMENT_INVALID", `effectiveFrom ${from} precedes the officer's active period start ${o.activeFrom}`);
  }
  if (o.activeTo && (to === null || to > o.activeTo)) {
    throw new OfficerRuleError("ASSIGNMENT_INVALID", `assignment extends beyond the officer's active period end ${o.activeTo}`);
  }
}

/**
 * Overlap rule for one officer's candidate mapping against their existing records (ended ones keep their recorded period, so they still count):
 *  - a `regular` post never overlaps another `regular` post of the same officer (a second post is
 *    an additional charge — that is what the type is for);
 *  - any other type may not duplicate an overlapping record for the same court + designation + type.
 * `ignoreId` excludes the record being superseded by a transfer.
 */
export function findAssignmentConflict(
  existing: readonly AssignmentLike[],
  cand: { officerId: string; courtId: string; designation: string; assignmentType: string; effectiveFrom: string; effectiveTo: string | null },
  ignoreId?: string,
): AssignmentLike | undefined {
  return existing.find((e) => {
    if (e.id === ignoreId) return false;
    if (e.officerId !== cand.officerId || e.assignmentType !== cand.assignmentType) return false;
    if (!periodsOverlap(e.effectiveFrom, e.effectiveTo, cand.effectiveFrom, cand.effectiveTo)) return false;
    return cand.assignmentType === "regular" || (e.courtId === cand.courtId && e.designation === cand.designation);
  });
}

export function assertNoConflict(
  existing: readonly AssignmentLike[],
  cand: Parameters<typeof findAssignmentConflict>[1],
  ignoreId?: string,
): void {
  const hit = findAssignmentConflict(existing, cand, ignoreId);
  if (hit) {
    throw new OfficerRuleError("ASSIGNMENT_CONFLICT",
      `overlaps ${hit.assignmentType} assignment ${hit.id} (${hit.effectiveFrom}..${hit.effectiveTo ?? "open"})`);
  }
}

/** Ending may shorten an assignment but never lengthen it, and never precede its start. */
export function assertEndable(a: AssignmentLike, effectiveTo: string): void {
  if (a.endedAt) throw new OfficerRuleError("ASSIGNMENT_ALREADY_ENDED", `assignment ${a.id} is already closed`);
  assertPeriod(a.effectiveFrom, effectiveTo, "end");
  if (a.effectiveTo !== null && effectiveTo > a.effectiveTo) {
    throw new OfficerRuleError("ASSIGNMENT_INVALID", `effectiveTo ${effectiveTo} would lengthen the assignment (currently ends ${a.effectiveTo})`);
  }
}

/** A transfer takes effect on `effectiveFrom`; the predecessor is closed the day before. */
export function transferCloseDate(a: AssignmentLike, effectiveFrom: string): string {
  if (a.endedAt) throw new OfficerRuleError("ASSIGNMENT_ALREADY_ENDED", `assignment ${a.id} is already closed`);
  if (!isValidIsoDate(effectiveFrom)) throw new OfficerRuleError("ASSIGNMENT_INVALID", `bad effectiveFrom '${effectiveFrom}'`);
  if (effectiveFrom <= a.effectiveFrom) {
    throw new OfficerRuleError("ASSIGNMENT_INVALID", `transfer date ${effectiveFrom} must fall after the assignment start ${a.effectiveFrom}`);
  }
  const close = addDaysIso(effectiveFrom, -1);
  if (a.effectiveTo !== null && a.effectiveTo < close) {
    throw new OfficerRuleError("ASSIGNMENT_INVALID", `assignment already ended on ${a.effectiveTo}, before the transfer date`);
  }
  return close;
}

/** A substitute must stay inside the period of the assignment it covers. */
export function assertSubstituteWithin(orig: AssignmentLike, from: string, to: string | null): void {
  if (orig.endedAt) throw new OfficerRuleError("ASSIGNMENT_ALREADY_ENDED", `assignment ${orig.id} is already closed`);
  assertPeriod(from, to, "substitute period");
  if (from < orig.effectiveFrom || (orig.effectiveTo !== null && (to === null || to > orig.effectiveTo))) {
    throw new OfficerRuleError("ASSIGNMENT_INVALID",
      `substitute period must lie within the covered assignment (${orig.effectiveFrom}..${orig.effectiveTo ?? "open"})`);
  }
}

// ─── As-of resolution ───────────────────────────────────────────────────────────

export type Holder<T extends AssignmentLike> = T & {
  /** ids of substitute assignments covering this holder on the date */
  coveredBy: string[];
  /** true when an active substitute covers this holder (officer on leave / delegated cover) */
  covered: boolean;
};

/** Who holds a court on `asOf`: active mappings, each flagged with the substitutes covering them. */
export function resolveHolders<T extends AssignmentLike>(assignments: readonly T[], asOf: string): Holder<T>[] {
  const active = assignments.filter((a) => isActiveOn(a, asOf));
  return active.map((a) => {
    const coveredBy = a.assignmentType === "substitute" ? []
      : active.filter((s) => s.assignmentType === "substitute" && s.substituteForAssignmentId === a.id).map((s) => s.id);
    return { ...a, coveredBy, covered: coveredBy.length > 0 };
  });
}

/** Full history, oldest first (stable: start date, then creation id order). */
export function sortHistory<T extends Pick<AssignmentLike, "effectiveFrom" | "id">>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.id.localeCompare(b.id));
}
