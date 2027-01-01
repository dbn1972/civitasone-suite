/**
 * working-calendar pure domain (§7 working calendar, §17.4 holiday calendar, §18, §47).
 *
 * Deterministic, I/O-free and LLM-free. All dates are UTC DATE-ONLY YYYY-MM-DD strings, so
 * the math is timezone/DST-free and leap-year-correct; "today" is never read here.
 *
 * Nothing is hardcoded into the logic (§47): the weekly-off set, holidays and vacations are
 * DATA (the `working-calendar` master). DEFAULT_WEEKLY_OFF_DAYS is only the documented
 * fallback used when a calendar carries holidays/vacations but no explicit weekly-off config.
 */
import { createHash } from "node:crypto";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** A REAL calendar date in strict YYYY-MM-DD form. */
export function isValidIsoDate(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = ISO_RE.exec(v);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 9999) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function assertIso(v: string, label: string): void {
  if (!isValidIsoDate(v)) throw new Error(`INVALID_DATE: ${label} '${v}' is not a valid YYYY-MM-DD date`);
}

function toUtcMs(iso: string): number {
  const m = ISO_RE.exec(iso)!;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDays(iso: string, days: number): string {
  return new Date(toUtcMs(iso) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday (UTC; matches Date#getUTCDay and the DB weekly_off_days column). */
export function weekdayOf(iso: string): number {
  assertIso(iso, "date");
  return new Date(toUtcMs(iso)).getUTCDay();
}

// ─── Model ──────────────────────────────────────────────────────────────────────

export const HOLIDAY_SCOPES = ["national", "state", "court"] as const;
export type HolidayScope = typeof HOLIDAY_SCOPES[number];

/** Documented fallback weekly-off set (Sat/Sun) — used only when no weekly-off config row exists. */
export const DEFAULT_WEEKLY_OFF_DAYS: readonly number[] = [0, 6];

export type CalendarHoliday = { date: string; name?: string; recurringAnnual?: boolean };
export type CalendarVacation = { startDate: string; endDate: string; name?: string };

export type WorkingCalendar = {
  weeklyOffDays: readonly number[];
  holidays: readonly CalendarHoliday[];
  vacations: readonly CalendarVacation[];
};

/** Validate a weekly-off set: integers 0..6, de-duplicated, and at least ONE working weekday left. */
export function normalizeWeeklyOff(days: readonly number[]): number[] {
  const set = new Set<number>();
  for (const d of days) {
    if (!Number.isInteger(d) || d < 0 || d > 6) throw new Error(`INVALID_WEEKLY_OFF: '${d}' is not a weekday 0..6`);
    set.add(d);
  }
  if (set.size >= 7) throw new Error("INVALID_WEEKLY_OFF: at least one weekday must remain a working day");
  return [...set].sort((a, b) => a - b);
}

/** Does `iso` fall on a recorded holiday (exact date, or the same month-day for a recurring one)? */
export function isHoliday(iso: string, cal: Pick<WorkingCalendar, "holidays">): boolean {
  assertIso(iso, "date");
  const md = iso.slice(5);
  return cal.holidays.some((h) => h.date === iso || (h.recurringAnnual === true && h.date.slice(5) === md));
}

/** Does `iso` fall inside any vacation range (inclusive on both ends)? */
export function isVacation(iso: string, cal: Pick<WorkingCalendar, "vacations">): boolean {
  assertIso(iso, "date");
  return cal.vacations.some((v) => iso >= v.startDate && iso <= v.endDate);
}

/** A working day is not a weekly-off weekday, not a holiday and not inside a vacation. */
export function isWorkingDay(iso: string, cal: WorkingCalendar): boolean {
  if (cal.weeklyOffDays.includes(weekdayOf(iso))) return false;
  return !isHoliday(iso, cal) && !isVacation(iso, cal);
}

/** Safety bound on the forward scan (a vacation is never this long; guards a misconfigured calendar). */
const MAX_SCAN_DAYS = 3660;

/** `iso` itself when it is a working day, else the NEXT working day after it (rollover). */
export function nextWorkingDay(iso: string, cal: WorkingCalendar): string {
  assertIso(iso, "date");
  let cur = iso;
  for (let i = 0; i <= MAX_SCAN_DAYS; i++) {
    if (isWorkingDay(cur, cal)) return cur;
    cur = addDays(cur, 1);
  }
  throw new Error("CALENDAR_NO_WORKING_DAY: no working day found within 10 years — check the weekly-off/holiday/vacation configuration");
}

/**
 * `iso` moved by `n` WORKING days (the start day is not counted). `n > 0` moves forward,
 * `n < 0` backward, `n = 0` is the identity. Every landed-on day is a working day.
 */
export function addWorkingDays(iso: string, n: number, cal: WorkingCalendar): string {
  assertIso(iso, "date");
  if (!Number.isInteger(n)) throw new Error(`INVALID_DAYS: '${n}' is not an integer`);
  const step = n < 0 ? -1 : 1;
  let remaining = Math.abs(n);
  let cur = iso;
  let scanned = 0;
  while (remaining > 0) {
    cur = addDays(cur, step);
    if (++scanned > MAX_SCAN_DAYS + Math.abs(n) * 8) {
      throw new Error("CALENDAR_NO_WORKING_DAY: working-day scan exceeded its bound — check the calendar configuration");
    }
    if (isWorkingDay(cur, cal)) remaining--;
  }
  return cur;
}

/**
 * Limitation Act s.4 / General Clauses Act s.10: a due date falling on a non-working day is
 * extended to the NEXT working day. With no calendar (null/undefined) the date is unchanged —
 * rollover is opt-in, so behaviour is explicit and nothing regresses where no calendar is set.
 */
export function rollToWorkingDay(iso: string, cal: WorkingCalendar | null | undefined): string {
  return cal ? nextWorkingDay(iso, cal) : iso;
}

// ─── Resolution (court-specific → tenant default) — pure ────────────────────────

export type ConfigRow = { courtId: string | null; weeklyOffDays: readonly number[]; rolloverEnabled: boolean };
export type HolidayRow = { courtId: string | null; holidayDate: string; name: string; recurringAnnual: boolean };
export type VacationRow = { courtId: string | null; name: string; startDate: string; endDate: string };

/**
 * Build the effective calendar for `courtId` from the tenant's ACTIVE rows.
 *  - weekly-off + rollover switch: the court's own config row wins, else the tenant default row;
 *  - holidays / vacations: the union of the court's rows and the tenant-default rows.
 * Returns null (no calendar ⇒ no rollover) when rollover is switched off or nothing at all is
 * configured for the tenant/court — so an unconfigured tenant keeps raw-calendar-day behaviour.
 */
export function buildEffectiveCalendar(
  courtId: string | null,
  configs: readonly ConfigRow[],
  holidays: readonly HolidayRow[],
  vacations: readonly VacationRow[],
): WorkingCalendar | null {
  const applies = (r: { courtId: string | null }) => r.courtId === null || (courtId !== null && r.courtId === courtId);
  const cfg = (courtId !== null ? configs.find((c) => c.courtId === courtId) : undefined)
    ?? configs.find((c) => c.courtId === null);
  if (cfg && !cfg.rolloverEnabled) return null;
  const hs = holidays.filter(applies);
  const vs = vacations.filter(applies);
  if (!cfg && hs.length === 0 && vs.length === 0) return null;
  return {
    weeklyOffDays: cfg ? normalizeWeeklyOff(cfg.weeklyOffDays) : DEFAULT_WEEKLY_OFF_DAYS,
    holidays: hs.map((h) => ({ date: h.holidayDate, name: h.name, recurringAnnual: h.recurringAnnual })),
    vacations: vs.map((v) => ({ startDate: v.startDate, endDate: v.endDate, name: v.name })),
  };
}

// ─── Id derivation (idempotency) ────────────────────────────────────────────────

const scopeKey = (courtId: string | null): string => courtId ?? "default";
const norm = (s: string): string => createHash("sha256").update(s.trim().toLowerCase()).digest("hex").slice(0, 16);

export function deriveHolidayId(tenantId: string, courtId: string | null, date: string, name: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:wcal-holiday:${scopeKey(courtId)}:${date}:${norm(name)}`);
}
export function deriveVacationId(tenantId: string, courtId: string | null, startDate: string, name: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:wcal-vacation:${scopeKey(courtId)}:${startDate}:${norm(name)}`);
}
export function deriveCalendarConfigId(tenantId: string, courtId: string | null): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:wcal-config:${scopeKey(courtId)}`);
}
