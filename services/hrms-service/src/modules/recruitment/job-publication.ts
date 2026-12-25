/**
 * Job publication & career portal domain (pure). The application-open gate
 * (status + published + closing deadline, R-RA-0069) and the corrigendum action
 * vocabulary (R-RA-0068). `now` is passed in — no Date.now here.
 */

export interface VacancyView {
  status: string;
  // Should always be a real boolean off the Drizzle `boolean` column, but a
  // raw/serialised read (e.g. JSON round-trip) can hand this back as the
  // STRING "true"/"false" — which is truthy in JS either way, so a bare
  // `!v.isPublished` silently treats an unpublished vacancy as published.
  // Accept both shapes and normalise via isPublishedTrue() below.
  isPublished: boolean | string;
  applicationDeadline?: string | Date | null; // precise closing datetime
  /** Calendar closing date (YYYY-MM-DD, the job_openings.closes_at column). Used when no
   *  precise applicationDeadline is set: the opening accepts applications through the end of
   *  that day in IST. */
  closesAt?: string | Date | null;
}

/** Milliseconds for a deadline value (ISO string or Date), or null. */
function deadlineMs(d: string | Date | null | undefined): number | null {
  if (!d) return null;
  const t = d instanceof Date ? d.getTime() : Date.parse(d);
  return Number.isNaN(t) ? null : t;
}

/**
 * The effective closing instant: the precise applicationDeadline when set, else the END of the
 * closesAt calendar day (IST). A vacancy created through POST /job-openings only ever carries
 * closesAt, so without this fallback the deadline was never enforced on apply.
 */
function effectiveDeadlineMs(v: Pick<VacancyView, "applicationDeadline" | "closesAt">): number | null {
  const precise = deadlineMs(v.applicationDeadline ?? null);
  if (precise !== null) return precise;
  const c = v.closesAt;
  if (!c) return null;
  const day = c instanceof Date ? c.toISOString().slice(0, 10) : String(c).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const startOfDayIst = Date.parse(`${day}T00:00:00Z`) - IST_OFFSET_MS;
  return Number.isNaN(startOfDayIst) ? null : startOfDayIst + 86_400_000 - 1;
}

/** Normalises a possibly-stringified boolean (see VacancyView.isPublished). */
function isPublishedTrue(isPublished: boolean | string): boolean {
  return isPublished === true || isPublished === "true";
}

const IST_OFFSET_MS = 330 * 60_000;
/** The Asia/Kolkata calendar date (YYYY-MM-DD) of an instant. */
export function istDateOf(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Default application window (days) for an opening published from a requisition without an explicit closesAt. */
export const DEFAULT_APPLICATION_WINDOW_DAYS = 30;

/** `day` (YYYY-MM-DD) plus `days` calendar days. */
export function addDaysIso(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Why a vacancy may NOT be published to the public careers page right now, or null when it may.
 * Only an open vacancy whose deadline date (IST) is not before today (IST) can be published.
 * Unpublishing is never blocked, so callers only ask this when publishing.
 */
export function publishBlockReason(v: Pick<VacancyView, "status" | "applicationDeadline" | "closesAt">, nowMs: number): { code: string; message: string } | null {
  if (v.status !== "open") return { code: "VACANCY_NOT_OPEN", message: "only an open vacancy can be published" };
  const dl = effectiveDeadlineMs(v);
  if (dl !== null && istDateOf(dl) < istDateOf(nowMs)) return { code: "DEADLINE_PASSED", message: "the application deadline has passed; extend it before publishing" };
  return null;
}

/**
 * May a candidate apply right now? Requires an OPEN, PUBLISHED vacancy whose
 * closing deadline (if set) has not passed. After the deadline the only way to
 * accept applications is an authorised extension (which pushes the deadline out).
 */
export function isApplicationOpen(v: VacancyView, nowMs: number, requirePublished = true): boolean {
  if (v.status !== "open") return false;
  if (requirePublished && !isPublishedTrue(v.isPublished)) return false;
  const dl = effectiveDeadlineMs(v);
  return dl === null || nowMs <= dl;
}

/** Reason an application is refused, for a clear candidate-facing message. */
export function applicationClosedReason(v: VacancyView, nowMs: number): string {
  if (v.status === "cancelled") return "this vacancy has been cancelled";
  if (v.status !== "open" || !isPublishedTrue(v.isPublished)) return "this vacancy is not accepting applications";
  const dl = effectiveDeadlineMs(v);
  if (dl !== null && nowMs > dl) return "the application deadline has passed";
  return "this vacancy is not accepting applications";
}

export const CORRIGENDUM_ACTIONS = ["corrigendum", "extension", "cancellation"] as const;
export type CorrigendumAction = (typeof CORRIGENDUM_ACTIONS)[number];
