/**
 * Leave application date window. A leave request must start/end within
 * [today - LEAVE_LOOKBACK_DAYS, today + LEAVE_LOOKAHEAD_DAYS]; anything outside
 * (e.g. 1990-01-01 or 2099-01-05) is refused server-side with LEAVE_DATE_OUT_OF_WINDOW.
 * Overridable per deployment via LEAVE_LOOKBACK_DAYS / LEAVE_LOOKAHEAD_DAYS env vars.
 */
/** Positive-integer env var, else `fallback`. Empty/blank, zero, negative, fractional and non-numeric all fall back. */
export function envDays(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export const LEAVE_LOOKBACK_DAYS = envDays("LEAVE_LOOKBACK_DAYS", 365);
export const LEAVE_LOOKAHEAD_DAYS = envDays("LEAVE_LOOKAHEAD_DAYS", 365);
export const LEAVE_DATE_OUT_OF_WINDOW = "LEAVE_DATE_OUT_OF_WINDOW";

function shift(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The inclusive [min, max] YYYY-MM-DD window for `today` (default: now, UTC date). */
export function leaveDateWindow(today: string = new Date().toISOString().slice(0, 10)): { min: string; max: string } {
  return { min: shift(today, -LEAVE_LOOKBACK_DAYS), max: shift(today, LEAVE_LOOKAHEAD_DAYS) };
}

/** Null when both dates are inside the window, otherwise the refusal text. */
export function leaveDateWindowRefusal(fromDate: string, toDate: string, today?: string): string | null {
  const { min, max } = leaveDateWindow(today);
  if (fromDate >= min && toDate <= max) return null;
  return `leave ${fromDate}..${toDate} is outside the allowed window ${min}..${max} `
    + `(up to ${LEAVE_LOOKBACK_DAYS} days back and ${LEAVE_LOOKAHEAD_DAYS} days ahead of today)`;
}
