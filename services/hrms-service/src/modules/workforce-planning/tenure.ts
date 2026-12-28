/**
 * Pure tenure helpers for workforce analytics (GAP-HR-WORKFORCE-ANALYTICS-09,
 * HRM manual UAT). Kept dependency-free so it can be unit-tested without a DB.
 *
 * /hr/workforce/analytics rendered an average tenure of -2.4 years because
 * some employees carry a future `date_of_joining` (bad seed data), making
 * `CURRENT_DATE - date_of_joining` negative. The SQL now clamps each row's
 * tenure to >= 0 with GREATEST(..., 0); this is the defensive second layer
 * that guarantees a finite, non-negative result (or null when unknown)
 * regardless of what the driver / DB returns.
 */
export function normalizeAvgTenureYears(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, n);
}
