/**
 * Cadre/grade seniority ranking and DPC eligibility screening -- pure, no DB, no I/O.
 *
 * Ranking is a TOTAL order, so the same inputs always give the same list whatever order the rows arrive in:
 *   1. date in grade ASC      (earlier entry into the present grade = senior; initial appointment or promotion)
 *   2. date of birth ASC      (older = senior; unknown DoB ranks last)
 *   3. roster point ASC       (the reservation roster's point number; none ranks last)
 *   4. employee number ASC    (final, so no two officers ever tie)
 * OWNER DECISION (flag, do not silently change): this chain is the brief's example order. Inter-se seniority of
 * officers promoted in the same order (panel rank) is NOT a tie-break here; they share the promotion's effective
 * date and fall to date of birth. If the department's rule is "panel order governs", add it between 1 and 2.
 */

export const TIE_BREAK_RULE = "date_in_grade ASC > date_of_birth ASC (older first) > roster_point ASC > employee_no ASC";
export const TIE_BREAK_KEYS = ["date_in_grade", "date_of_birth", "roster_point", "employee_no"] as const;
export type TieBreakKey = (typeof TIE_BREAK_KEYS)[number];

export interface SeniorityCandidate {
  employeeId: string; employeeNo: string; fullName: string; designationId: string; departmentId: string;
  dateOfJoining: string; dateOfBirth: string | null; dateInGrade: string; rosterPoint: number | null;
}
export interface RankedCandidate extends SeniorityCandidate { rank: number; tieBreakTrace: string }

const FAR_DATE = "9999-12-31";

/** Natural order for employee numbers: digit runs are zero-padded so "E9" sorts before "E10". */
export function naturalKey(no: string): string { return no.replace(/\d+/g, (d) => d.padStart(12, "0")); }

function keyValues(c: SeniorityCandidate): [string, string, number, string] {
  return [c.dateInGrade, c.dateOfBirth ?? FAR_DATE, c.rosterPoint ?? Number.MAX_SAFE_INTEGER, naturalKey(c.employeeNo)];
}

/** Index of the first key on which a and b differ (-1 when identical on every key). */
function firstDifferingKey(a: SeniorityCandidate, b: SeniorityCandidate): number {
  const ka = keyValues(a); const kb = keyValues(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return i;
  return -1;
}

export function compareSeniority(a: SeniorityCandidate, b: SeniorityCandidate): number {
  const ka = keyValues(a); const kb = keyValues(b);
  for (let i = 0; i < ka.length; i++) {
    if (ka[i]! < kb[i]!) return -1;
    if (ka[i]! > kb[i]!) return 1;
  }
  return a.employeeId < b.employeeId ? -1 : a.employeeId > b.employeeId ? 1 : 0;
}

/** Rank the candidates; each entry records the key that separated it from the officer just above it. */
export function rankSeniority(input: readonly SeniorityCandidate[]): RankedCandidate[] {
  const sorted = [...input].sort(compareSeniority);
  return sorted.map((c, i) => {
    const prev = i > 0 ? sorted[i - 1]! : null;
    const idx = prev ? firstDifferingKey(prev, c) : -1;
    return { ...c, rank: i + 1, tieBreakTrace: prev === null ? "first in list" : idx >= 0 ? `after #${i} on ${TIE_BREAK_KEYS[idx]}` : "identical keys: ordered by employee id" };
  });
}

/** Whole calendar months between two ISO dates (month/day aware, never negative). */
export function monthsBetween(fromISO: string, toISO: string): number {
  const a = new Date(`${fromISO.slice(0, 10)}T00:00:00Z`);
  const b = new Date(`${toISO.slice(0, 10)}T00:00:00Z`);
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) m -= 1;
  return Math.max(0, m);
}

export interface ScreenInput {
  dateInGrade: string; asOf: string; minQualifyingYears: number;
  /** Disclosed APAR overall grades (1..10), most recent first. */
  aparGradesNewestFirst: readonly number[]; aparYears: number; aparBenchmarkGrade: number;
  employeeStatus: string;
}
export interface ScreenResult {
  eligible: boolean; reasons: string[]; qualifyingYears: number; aparCount: number; aparMin: number | null; aparAvg: number | null;
}

/**
 * Eligibility: qualifying service in the feeder grade, the APAR benchmark in EACH of the latest `aparYears` disclosed
 * APARs (fewer on record than required is itself a reason), and not under suspension (sealed-cover procedure applies).
 * OWNER DECISIONS: the benchmark grade and the number of APARs are inputs of the DPC, defaulted by the route.
 */
export function screenCandidate(i: ScreenInput): ScreenResult {
  const reasons: string[] = [];
  const months = monthsBetween(i.dateInGrade, i.asOf);
  const qualifyingYears = Math.round((months / 12) * 100) / 100;
  if (months < Math.round(i.minQualifyingYears * 12)) reasons.push(`qualifying service ${qualifyingYears} years in the feeder grade is below the ${i.minQualifyingYears} years required`);
  const window = i.aparGradesNewestFirst.slice(0, i.aparYears);
  if (window.length < i.aparYears) reasons.push(`only ${window.length} disclosed APAR(s) on record; ${i.aparYears} required`);
  const below = window.filter((g) => g < i.aparBenchmarkGrade);
  if (below.length > 0) reasons.push(`${below.length} of the latest ${window.length} APAR(s) are below the benchmark grade ${i.aparBenchmarkGrade}`);
  if (i.employeeStatus === "suspended") reasons.push("under suspension: the sealed-cover procedure applies, not a regular DPC consideration");
  const aparMin = window.length ? Math.min(...window) : null;
  const aparAvg = window.length ? Math.round((window.reduce((s, g) => s + g, 0) / window.length) * 100) / 100 : null;
  return { eligible: reasons.length === 0, reasons, qualifyingYears, aparCount: window.length, aparMin, aparAvg };
}

export type Recommendation = "pending" | "fit" | "unfit" | "deferred";
export interface PanelRow { employeeId: string; seniorityRank: number; eligible: boolean; recommendation: Recommendation }

/**
 * The panel: FIT candidates in seniority order; the first `vacancies` are empanelled (panel position 1..n), the rest
 * stay on the select list without a position (they are promoted only if a vacancy is later released). Unfit and
 * deferred candidates, and the ineligible, never get a position.
 */
export function assignPanel(rows: readonly PanelRow[], vacancies: number): Map<string, { panelPosition: number | null; empanelled: boolean }> {
  const out = new Map<string, { panelPosition: number | null; empanelled: boolean }>();
  for (const r of rows) out.set(r.employeeId, { panelPosition: null, empanelled: false });
  const fit = rows.filter((r) => r.eligible && r.recommendation === "fit").sort((a, b) => a.seniorityRank - b.seniorityRank);
  fit.forEach((r, i) => { if (i < vacancies) out.set(r.employeeId, { panelPosition: i + 1, empanelled: true }); });
  return out;
}
