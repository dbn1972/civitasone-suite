/**
 * Government advances — read models + tolerant mappers.
 *
 * payroll-service answers with BARE keyed bodies ({ advances: [...] }, { types: [...] },
 * { schedule: [...] }) rather than a { data } envelope; every *Minor value is an
 * integer paise NUMBER on the wire. Mappers never throw: a malformed row is dropped,
 * a malformed body maps to null (=> the loader reports source "error").
 */
export type AdvanceStatus = "applied" | "sanctioned" | "rejected" | "disbursed" | "closed";
export const ADVANCE_STATUSES: readonly AdvanceStatus[] = ["applied", "sanctioned", "rejected", "disbursed", "closed"];

export type AdvanceType = {
  code: string;
  name: string;
  interestBearing: boolean;
  interestRateBps: number;
  maxPrincipalMinor: number | null;
  maxBasicMultiple: number | null;
  maxPrincipalInstalments: number;
  maxInterestInstalments: number;
  oneActivePerType: boolean;
  active: boolean;
  /** True until the tenant has saved its own rule (the platform default is in force). */
  provisional: boolean;
};

export type Advance = {
  id: string;
  advanceNo: string;
  employeeId: string;
  typeCode: string;
  status: AdvanceStatus;
  purpose: string | null;
  requestedMinor: number;
  sanctionedMinor: number | null;
  principalInstalments: number;
  interestInstalments: number | null;
  interestRateBps: number;
  payLevel: number | null;
  principalOutstandingMinor: number;
  interestAccruedMinor: number;
  interestRecoveredMinor: number;
  interestOutstandingMinor: number;
  recoveryStartPeriod: string | null;
  appliedBy: string | null;
  sanctionedBy: string | null;
  sanctionedAt: string | null;
  disbursedAt: string | null;
  closedAt: string | null;
  closureReason: string | null;
  createdAt: string | null;
};

export type ScheduleRow = {
  seq: number;
  kind: string;
  duePeriod: string;
  amountMinor: number;
  deductedMinor: number;
  status: string;
};

export type ForeclosureQuote = {
  principalMinor: number;
  interestMinor: number;
  totalMinor: number;
};

export type Recovery = {
  advanceId: string;
  advanceNo: string;
  employeeId: string;
  kind: string;
  seq: number;
  duePeriod: string;
  remainingMinor: number;
};

// ─── coercers ────────────────────────────────────────────────────────────────

export function obj(x: unknown): Record<string, unknown> | null {
  return x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
}
export function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v == null ? fallback : String(v);
}
export function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}
export function num(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
export function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const STATUS_SET = new Set<string>(ADVANCE_STATUSES);

// ─── mappers ─────────────────────────────────────────────────────────────────

export function mapAdvanceType(raw: unknown): AdvanceType | null {
  const o = obj(raw);
  if (!o || typeof o.code !== "string") return null;
  return {
    code: o.code,
    name: str(o.name, o.code),
    interestBearing: o.interestBearing === true,
    interestRateBps: num(o.interestRateBps),
    maxPrincipalMinor: numOrNull(o.maxPrincipalMinor),
    maxBasicMultiple: numOrNull(o.maxBasicMultiple),
    maxPrincipalInstalments: num(o.maxPrincipalInstalments, 1),
    maxInterestInstalments: num(o.maxInterestInstalments),
    oneActivePerType: o.oneActivePerType === true,
    active: o.active !== false,
    provisional: o.provisional === true,
  };
}

export function mapAdvanceTypes(payload: unknown): AdvanceType[] | null {
  const types = obj(payload)?.types;
  if (!Array.isArray(types)) return null;
  return types.map(mapAdvanceType).filter((t): t is AdvanceType => t !== null);
}

export function mapAdvance(raw: unknown): Advance | null {
  const o = obj(raw);
  if (!o || typeof o.id !== "string" || !STATUS_SET.has(str(o.status))) return null;
  return {
    id: o.id,
    advanceNo: str(o.advanceNo),
    employeeId: str(o.employeeId),
    typeCode: str(o.typeCode),
    status: o.status as AdvanceStatus,
    purpose: strOrNull(o.purpose),
    requestedMinor: num(o.requestedMinor),
    sanctionedMinor: numOrNull(o.sanctionedMinor),
    principalInstalments: num(o.principalInstalments),
    interestInstalments: numOrNull(o.interestInstalments),
    interestRateBps: num(o.interestRateBps),
    payLevel: numOrNull(o.payLevel),
    principalOutstandingMinor: num(o.principalOutstandingMinor),
    interestAccruedMinor: num(o.interestAccruedMinor),
    interestRecoveredMinor: num(o.interestRecoveredMinor),
    interestOutstandingMinor: num(o.interestOutstandingMinor),
    recoveryStartPeriod: strOrNull(o.recoveryStartPeriod),
    appliedBy: strOrNull(o.appliedBy),
    sanctionedBy: strOrNull(o.sanctionedBy),
    sanctionedAt: strOrNull(o.sanctionedAt),
    disbursedAt: strOrNull(o.disbursedAt),
    closedAt: strOrNull(o.closedAt),
    closureReason: strOrNull(o.closureReason),
    createdAt: strOrNull(o.createdAt),
  };
}

export function mapAdvances(payload: unknown): Advance[] | null {
  const rows = obj(payload)?.advances;
  if (!Array.isArray(rows)) return null;
  return rows.map(mapAdvance).filter((a): a is Advance => a !== null);
}

export function mapSchedule(payload: unknown): ScheduleRow[] | null {
  const rows = obj(payload)?.schedule;
  if (!Array.isArray(rows)) return null;
  const out: ScheduleRow[] = [];
  for (const r of rows) {
    const o = obj(r);
    if (!o) continue;
    out.push({
      seq: num(o.seq),
      kind: str(o.kind),
      duePeriod: str(o.duePeriod),
      amountMinor: num(o.amountMinor),
      deductedMinor: num(o.deductedMinor),
      status: str(o.status),
    });
  }
  return out;
}

export function mapQuote(payload: unknown): ForeclosureQuote | null {
  const o = obj(payload);
  if (!o || typeof o.totalMinor !== "number") return null;
  return { principalMinor: num(o.principalMinor), interestMinor: num(o.interestMinor), totalMinor: o.totalMinor };
}

export function mapRecoveries(payload: unknown): Recovery[] | null {
  const rows = obj(payload)?.recoveries;
  if (!Array.isArray(rows)) return null;
  const out: Recovery[] = [];
  for (const r of rows) {
    const o = obj(r);
    if (!o) continue;
    out.push({
      advanceId: str(o.advanceId),
      advanceNo: str(o.advanceNo),
      employeeId: str(o.employeeId),
      kind: str(o.kind),
      seq: num(o.seq),
      duePeriod: str(o.duePeriod),
      remainingMinor: num(o.remainingMinor),
    });
  }
  return out;
}
