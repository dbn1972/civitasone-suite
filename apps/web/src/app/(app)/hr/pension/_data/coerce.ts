/** Tolerant coercers shared by the leave-version / DPC / pension loaders (the services answer loosely typed JSON). */

export function pickData(payload: unknown): unknown {
  if (payload && typeof payload === "object" && "data" in payload) return (payload as { data: unknown }).data;
  return payload;
}

export function rec(x: unknown): Record<string, unknown> | null {
  return x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
}

export function arr(x: unknown): Record<string, unknown>[] {
  return Array.isArray(x) ? (x.filter((r) => rec(r)) as Record<string, unknown>[]) : [];
}

export function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v == null ? fallback : String(v);
}

export function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export function num(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return fallback;
}

export function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = num(v, Number.NaN);
  return Number.isNaN(n) ? null : n;
}

export function bool(v: unknown): boolean {
  return v === true;
}

/** Integer paise as a decimal string (bigint travels as a string; a number is accepted too). */
export function minor(v: unknown): string {
  if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(Math.trunc(v));
  return "0";
}

/** YYYY-MM-DD part of an ISO date / timestamp, or null. */
export function isoDay(v: unknown): string | null {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
}
