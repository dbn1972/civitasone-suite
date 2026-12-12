import { randomBytes } from "node:crypto";
export const LICENCE_STATUSES = ["active", "suspended", "cancelled", "expired"] as const;
export type LicenceStatus = (typeof LICENCE_STATUSES)[number];

export function canSuspend(status: string): boolean {
  return status === "active";
}

export function canCancel(status: string): boolean {
  return status === "active" || status === "suspended";
}

export function generateLicenceNumber(tenantShortCode: string, sequence: number): string {
  const year = new Date().getUTCFullYear();
  return `VLIC/${tenantShortCode}/${year}/${String(sequence).padStart(6, "0")}`;
}

export function generateVerificationCode(): string {
  return randomBytes(8).toString("hex").toUpperCase().substring(0, 8);
}

export function calculateLicenceFeeMinor(category: string): bigint {
  if (category === "food") return 200000n;
  if (category === "service") return 150000n;
  return 100000n;
}

/** DEF-57: configured licence term, in months (VENDOR_LICENCE_VALIDITY_MONTHS, default 12). */
export function licenceValidityMonths(): number {
  const n = Number(process.env.VENDOR_LICENCE_VALIDITY_MONTHS ?? "12");
  return Number.isInteger(n) && n > 0 && n <= 120 ? n : 12;
}

/** Calendar-month addition in UTC, clamping to the last day of a shorter month. */
export function addMonthsUtc(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/** Expiry for a licence starting at `from`, from the configured validity. */
export function computeValidUntil(from: Date): Date {
  return addMonthsUtc(from, licenceValidityMonths());
}

/** New expiry for a renewal: extends from the later of now and the current expiry. */
export function renewedValidUntil(currentValidUntil: Date | null, now: Date = new Date()): Date {
  const base = currentValidUntil && currentValidUntil.getTime() > now.getTime() ? currentValidUntil : now;
  return computeValidUntil(base);
}
