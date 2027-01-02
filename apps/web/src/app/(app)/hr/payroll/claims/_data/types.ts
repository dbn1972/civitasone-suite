/**
 * Employee claims — read models + tolerant mappers (bare keyed bodies: { claims }, { rules }).
 * Money is integer paise; the entitlement engine's per-line amounts arrive as digit strings.
 */
import { num, numOrNull, obj, str, strOrNull } from "../../govt-advances/_data/types";

export type ClaimType = "ltc" | "medical" | "cea" | "tada";
export const CLAIM_TYPES: readonly ClaimType[] = ["ltc", "medical", "cea", "tada"];
export type ClaimStatus = "submitted" | "verified" | "sanctioned" | "rejected" | "payment_recorded";
export const CLAIM_STATUSES: readonly ClaimStatus[] = ["submitted", "verified", "sanctioned", "rejected", "payment_recorded"];

export type EntitlementLine = {
  label: string;
  claimedMinor: string;
  allowedMinor: string;
  rule: string;
};
export type EntitlementIssue = {
  code: string;
  message: string;
};
export type Entitlement = {
  payLevel: number | null;
  provisional: boolean;
  claimedMinor: number;
  entitlementMinor: number;
  lines: EntitlementLine[];
  blockYear: string | null;
  academicYear: string | null;
  entitledClass: string | null;
  issues: EntitlementIssue[];
};

export type Claim = {
  id: string;
  claimNo: string;
  employeeId: string;
  claimType: ClaimType;
  status: ClaimStatus;
  payLevel: number | null;
  details: Record<string, unknown>;
  claimedMinor: number;
  entitlementMinor: number;
  breakdown: EntitlementLine[];
  approvedMinor: number | null;
  blockYear: string | null;
  academicYear: string | null;
  childRef: string | null;
  submittedBy: string | null;
  verifiedBy: string | null;
  sanctionedBy: string | null;
  sanctionedAt: string | null;
  paymentPeriod: string | null;
  createdAt: string | null;
};

export type ClaimRuleRow = {
  ruleCode: string;
  payLevelFrom: number;
  payLevelTo: number;
  value: number | null;
  textValue: string | null;
  provisional: boolean;
};

const CLAIM_TYPE_SET = new Set<string>(CLAIM_TYPES);
const CLAIM_STATUS_SET = new Set<string>(CLAIM_STATUSES);

function mapLine(raw: unknown): EntitlementLine | null {
  const o = obj(raw);
  if (!o) return null;
  return { label: str(o.label), claimedMinor: str(o.claimedMinor, "0"), allowedMinor: str(o.allowedMinor, "0"), rule: str(o.rule) };
}

/** The stored breakdown is either the lines array or { lines: [...] }; anything else yields no lines. */
export function breakdownLines(raw: unknown): EntitlementLine[] {
  const list = Array.isArray(raw) ? raw : Array.isArray(obj(raw)?.lines) ? (obj(raw)?.lines as unknown[]) : [];
  return list.map(mapLine).filter((l): l is EntitlementLine => l !== null);
}

export function mapClaim(raw: unknown): Claim | null {
  const o = obj(raw);
  if (!o || typeof o.id !== "string" || !CLAIM_TYPE_SET.has(str(o.claimType)) || !CLAIM_STATUS_SET.has(str(o.status))) return null;
  return {
    id: o.id,
    claimNo: str(o.claimNo),
    employeeId: str(o.employeeId),
    claimType: o.claimType as ClaimType,
    status: o.status as ClaimStatus,
    payLevel: numOrNull(o.payLevel),
    details: obj(o.details) ?? {},
    claimedMinor: num(o.claimedMinor),
    entitlementMinor: num(o.entitlementMinor),
    breakdown: breakdownLines(o.entitlementBreakdown),
    approvedMinor: numOrNull(o.approvedMinor),
    blockYear: strOrNull(o.blockYear),
    academicYear: strOrNull(o.academicYear),
    childRef: strOrNull(o.childRef),
    submittedBy: strOrNull(o.submittedBy),
    verifiedBy: strOrNull(o.verifiedBy),
    sanctionedBy: strOrNull(o.sanctionedBy),
    sanctionedAt: strOrNull(o.sanctionedAt),
    paymentPeriod: strOrNull(o.paymentPeriod),
    createdAt: strOrNull(o.createdAt),
  };
}

export function mapClaims(payload: unknown): Claim[] | null {
  const rows = obj(payload)?.claims;
  if (!Array.isArray(rows)) return null;
  return rows.map(mapClaim).filter((c): c is Claim => c !== null);
}

export function mapEntitlement(payload: unknown): Entitlement | null {
  const o = obj(payload);
  if (!o || typeof o.entitlementMinor !== "number") return null;
  const issues = Array.isArray(o.issues)
    ? o.issues.flatMap((i) => {
        const io = obj(i);
        return io ? [{ code: str(io.code), message: str(io.message) }] : [];
      })
    : [];
  return {
    payLevel: numOrNull(o.payLevel),
    provisional: o.provisional === true,
    claimedMinor: num(o.claimedMinor),
    entitlementMinor: o.entitlementMinor,
    lines: breakdownLines(o.lines),
    blockYear: strOrNull(o.blockYear),
    academicYear: strOrNull(o.academicYear),
    entitledClass: strOrNull(o.entitledClass),
    issues,
  };
}

export function mapClaimRules(payload: unknown): ClaimRuleRow[] | null {
  const rows = obj(payload)?.rules;
  if (!Array.isArray(rows)) return null;
  const out: ClaimRuleRow[] = [];
  for (const r of rows) {
    const o = obj(r);
    if (!o || typeof o.ruleCode !== "string") continue;
    out.push({
      ruleCode: o.ruleCode,
      payLevelFrom: num(o.payLevelFrom, 1),
      payLevelTo: num(o.payLevelTo, 18),
      value: numOrNull(o.value),
      textValue: strOrNull(o.textValue),
      provisional: o.provisional === true,
    });
  }
  return out;
}
