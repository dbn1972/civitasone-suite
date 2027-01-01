/**
 * Selection list domain (pure) — merit list + waitlist validation (R-RA-0153).
 * No I/O.
 */

export const ENTRY_CATEGORIES = ["selected", "waitlist"] as const;
export type EntryCategory = (typeof ENTRY_CATEGORIES)[number];

export interface Entry {
  applicationId: string;
  category: string;
  rank: number;
}

/**
 * Validate a full set of selection-list entries against the vacancy count and
 * ranking rules (empty array of errors = valid):
 *  - every category is known;
 *  - each application appears at most once (not in both selected and waitlist);
 *  - ranks within a category are unique AND contiguous from 1 (1..N);
 *  - the number of SELECTED entries does not exceed the vacancies.
 */
export function validateEntries(entries: readonly Entry[], vacancies: number): string[] {
  const errors: string[] = [];
  const seenApp = new Set<string>();
  const byCat: Record<string, number[]> = { selected: [], waitlist: [] };

  for (const e of entries) {
    if (!(ENTRY_CATEGORIES as readonly string[]).includes(e.category)) {
      errors.push(`unknown category "${e.category}"`);
      continue;
    }
    if (seenApp.has(e.applicationId)) errors.push(`application ${e.applicationId} appears more than once`);
    seenApp.add(e.applicationId);
    if (!Number.isInteger(e.rank) || e.rank < 1) errors.push(`invalid rank ${e.rank} for application ${e.applicationId}`);
    else byCat[e.category]!.push(e.rank);
  }

  for (const cat of ENTRY_CATEGORIES) {
    const ranks = [...(byCat[cat] ?? [])].sort((a, b) => a - b);
    if (new Set(ranks).size !== ranks.length) errors.push(`duplicate ${cat} rank`);
    // contiguous from 1
    for (let i = 0; i < ranks.length; i++) {
      if (ranks[i] !== i + 1) { errors.push(`${cat} ranks must be contiguous from 1 (missing ${i + 1})`); break; }
    }
  }

  if (byCat.selected!.length > vacancies) {
    errors.push(`selected count (${byCat.selected!.length}) exceeds vacancies (${vacancies})`);
  }
  return errors;
}

/** A validity period is required to approve, and it must be in the future (by day). */
export function validateApproval(validUntil: string | null | undefined, nowMs: number): string[] {
  if (!validUntil) return ["a validity period (validUntil) is required to approve a selection list"];
  const t = Date.parse(validUntil);
  if (Number.isNaN(t)) return ["validUntil is not a valid date"];
  if (Math.floor(t / 86_400_000) < Math.floor(nowMs / 86_400_000)) return ["the validity period must not be in the past"];
  return [];
}

/** Is a selection list currently within its validity window? (expiry check, R-RA-0153) */
export function isWithinValidity(validUntil: string | null | undefined, nowMs: number): boolean {
  if (!validUntil) return false;
  const t = Date.parse(validUntil);
  if (Number.isNaN(t)) return false;
  return Math.floor(nowMs / 86_400_000) <= Math.floor(t / 86_400_000);
}

// ---- D1: per-entry application checks (pure) ---------------------------

/** The slice of an application row the selection-entry and offer guards rely on. */
export interface ApplicationFacts {
  id: string;
  jobOpeningId: string;
  screeningDecision: string;
  stage: string;
  status: string;
}

export interface EntryApplicationProblems {
  notFound: string[];
  wrongOpening: string[];
  ineligible: string[];
}

/**
 * Every entry must reference an application that EXISTS (in the tenant), belongs to the
 * list's job opening, and is still eligible: shortlisted by screening and not withdrawn /
 * rejected / not_selected (the same terminal rule the offer route uses).
 */
export function checkEntryApplications(
  applicationIds: readonly string[], jobOpeningId: string, found: ReadonlyMap<string, ApplicationFacts>,
): EntryApplicationProblems {
  const out: EntryApplicationProblems = { notFound: [], wrongOpening: [], ineligible: [] };
  for (const id of new Set(applicationIds)) {
    const a = found.get(id);
    if (!a) { out.notFound.push(id); continue; }
    if (a.jobOpeningId !== jobOpeningId) { out.wrongOpening.push(id); continue; }
    const terminal = ["withdrawn", "rejected"].includes(a.status) || ["withdrawn", "rejected", "not_selected"].includes(a.stage);
    if (a.screeningDecision !== "shortlisted" || terminal) out.ineligible.push(id);
  }
  return out;
}

// ---- D2: offer gate on selection outcome (pure) -------------------------

export interface SelectionStanding { category: string; listStatus: string; validityUntil: string | null }

/**
 * An offer may only be made to a candidate who is a SELECTED (not waitlisted) entry on a
 * PUBLISHED, in-validity selection list. Returns null when offerable, else the refusal.
 */
export function offerSelectionGate(
  standings: readonly SelectionStanding[], nowMs: number,
): { code: "NOT_SELECTED" | "WAITLISTED"; message: string } | null {
  const live = standings.filter((s) => s.listStatus === "published" && isWithinValidity(s.validityUntil, nowMs));
  if (live.some((s) => s.category === "selected")) return null;
  if (live.some((s) => s.category === "waitlist")) {
    return { code: "WAITLISTED", message: "the candidate is waitlisted, not selected, on the published selection list; an offer can only be made to a selected candidate" };
  }
  return { code: "NOT_SELECTED", message: "an offer can only be made to a candidate selected on a published, in-validity selection list" };
}
