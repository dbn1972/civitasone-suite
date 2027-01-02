/**
 * Pure claim entitlement: LTC / medical / CEA / TA-DA by pay level. No DB, no clock. Callers pass the rules
 * in force (effectiveRules) and the employee's prior usage, so the route pre-check and the locked consumer
 * re-check run the same arithmetic. Money is bigint paise; nothing is ever rounded (all rules are integer paise).
 */
import { computeLtcExemption } from "../tax/ltc-exemption.js";
import { findRule, rulesProvisional, type EntitlementRule, type RuleCode } from "./entitlement-rules.js";

export type ClaimType = "ltc" | "medical" | "cea" | "tada";

export interface LtcDetails { journeyType: "hometown" | "all_india"; journeyDate: string; travellers: number; actualFareMinor: number; destination?: string | undefined }
export interface MedicalDetails { patientRelation: "self" | "spouse" | "child" | "parent"; treatmentFrom: string; treatmentTo: string; hospital: string; billedMinor: number }
export interface CeaDetails { childRef: string; academicYear: string; tuitionFeesMinor: number; hostelExpenseMinor: number }
export interface TadaDetails { tourFrom: string; tourTo: string; purpose: string; nights: number; fareMinor: number; lodgingMinor: number; dailyAllowanceClaimedMinor: number }
export type ClaimDetails = LtcDetails | MedicalDetails | CeaDetails | TadaDetails;

export interface PriorUsage {
  /** Non-rejected LTC claims of the employee in the same block year, by journey type. */
  ltcHometownInBlock: number;
  ltcAllIndiaInBlock: number;
  /** Distinct children with a live CEA claim in the same academic year, and whether THIS child is already one. */
  ceaOtherChildrenInYear: number;
  /** Live CEA claims already filed for THIS child in the academic year (a second one is a duplicate). */
  ceaThisChildInYear: number;
}

export interface EntitlementLine { label: string; claimedMinor: string; allowedMinor: string; rule: string }
export interface EntitlementResult {
  claimedMinor: bigint;
  entitlementMinor: bigint;
  lines: EntitlementLine[];
  blockYear: string | null;
  academicYear: string | null;
  childRef: string | null;
  /** Hard refusals (block limit, too many travellers / children): the claim cannot be accepted at all. */
  issues: Array<{ code: string; message: string }>;
  /** Informational: the medical ward entitlement / LTC class of travel for the pay level. */
  entitledClass: string | null;
}

/** Case/whitespace-insensitive identity of a child, so "Aarav" and " aarav " are the same CEA beneficiary. */
export const normChildRef = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, " ");

/** The entitlement rules a claim actually consulted: its provisional flag depends on these alone, not on unrelated overrides. */
export function claimRuleCodes(type: ClaimType, details: unknown): RuleCode[] {
  if (type === "ltc") {
    const hometown = (details as { journeyType?: string }).journeyType === "hometown";
    return [hometown ? "LTC_FARE_CAP_HOMETOWN" : "LTC_FARE_CAP_ALL_INDIA", "LTC_MAX_TRAVELLERS", "LTC_CLASS",
      hometown ? "LTC_BLOCK_LIMIT_HOMETOWN" : "LTC_BLOCK_LIMIT_ALL_INDIA"];
  }
  if (type === "medical") return ["MEDICAL_WARD", "MEDICAL_PER_CLAIM_CAP"];
  if (type === "cea") return ["CEA_PER_CHILD_ANNUAL", "CEA_HOSTEL_PER_CHILD_ANNUAL", "CEA_MAX_CHILDREN"];
  return ["TADA_DAILY_ALLOWANCE", "TADA_LODGING_CAP_PER_NIGHT"];
}
export const claimProvisional = (type: ClaimType, details: unknown, overrides: readonly EntitlementRule[]): boolean =>
  rulesProvisional(overrides, claimRuleCodes(type, details));

/** 4-year LTC blocks: 2022-25, 2026-29, ... from the journey date's calendar year. */
export function ltcBlockYear(journeyDate: string): string {
  const year = Number(journeyDate.slice(0, 4));
  const start = 2022 + Math.floor((year - 2022) / 4) * 4;
  return `${start}-${String((start + 3) % 100).padStart(2, "0")}`;
}

/** Inclusive number of calendar days between two YYYY-MM-DD dates (UTC arithmetic, no clock). */
export function inclusiveDays(from: string, to: string): number {
  const a = Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, Number(from.slice(8, 10)));
  const b = Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 1, Number(to.slice(8, 10)));
  return Math.round((b - a) / 86_400_000) + 1;
}

const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const fmt = (v: bigint): string => v.toString();

function need(rules: readonly EntitlementRule[], code: RuleCode, level: number): EntitlementRule {
  const r = findRule(rules, code, level);
  if (!r) throw new RangeError(`no ${code} rule covers pay level ${level}`);
  return r;
}
const val = (r: EntitlementRule): bigint => r.value ?? 0n;

export function computeEntitlement(
  type: ClaimType, payLevel: number, details: ClaimDetails, rules: readonly EntitlementRule[], prior: PriorUsage,
): EntitlementResult {
  const issues: EntitlementResult["issues"] = [];
  const lines: EntitlementLine[] = [];
  let blockYear: string | null = null;
  let academicYear: string | null = null;
  let childRef: string | null = null;
  let entitledClass: string | null = null;

  if (type === "ltc") {
    const d = details as LtcDetails;
    blockYear = ltcBlockYear(d.journeyDate);
    const capCode: RuleCode = d.journeyType === "hometown" ? "LTC_FARE_CAP_HOMETOWN" : "LTC_FARE_CAP_ALL_INDIA";
    const cap = need(rules, capCode, payLevel);
    const maxTravellers = Number(val(need(rules, "LTC_MAX_TRAVELLERS", payLevel)));
    const limit = Number(val(need(rules, d.journeyType === "hometown" ? "LTC_BLOCK_LIMIT_HOMETOWN" : "LTC_BLOCK_LIMIT_ALL_INDIA", payLevel)));
    const used = d.journeyType === "hometown" ? prior.ltcHometownInBlock : prior.ltcAllIndiaInBlock;
    if (d.travellers > maxTravellers) issues.push({ code: "TOO_MANY_TRAVELLERS", message: `at most ${maxTravellers} persons may travel on one LTC claim` });
    if (used >= limit) issues.push({ code: "LTC_BLOCK_LIMIT_REACHED", message: `${used} of ${limit} ${d.journeyType} journeys already claimed in block ${blockYear}` });
    const actual = BigInt(d.actualFareMinor);
    const ceiling = val(cap) * BigInt(d.travellers);
    entitledClass = findRule(rules, "LTC_CLASS", payLevel)?.textValue ?? null;
    lines.push({ label: `LTC ${d.journeyType === "hometown" ? "home-town" : "anywhere-in-India"} fare, ${d.travellers} traveller(s)`, claimedMinor: fmt(actual), allowedMinor: fmt(min(actual, ceiling)), rule: `${capCode} ${fmt(val(cap))}/person (level ${payLevel})` });
    return finish(actual, min(actual, ceiling), lines, blockYear, academicYear, childRef, issues, entitledClass);
  }

  if (type === "medical") {
    const d = details as MedicalDetails;
    const billed = BigInt(d.billedMinor);
    const capRule = findRule(rules, "MEDICAL_PER_CLAIM_CAP", payLevel);
    const allowed = capRule?.value != null ? min(billed, capRule.value) : billed;
    entitledClass = findRule(rules, "MEDICAL_WARD", payLevel)?.textValue ?? null;
    lines.push({ label: "Medical reimbursement (verified bills)", claimedMinor: fmt(billed), allowedMinor: fmt(allowed), rule: capRule?.value != null ? `MEDICAL_PER_CLAIM_CAP ${fmt(capRule.value)}` : "actuals, on verification" });
    return finish(billed, allowed, lines, blockYear, academicYear, childRef, issues, entitledClass);
  }

  if (type === "cea") {
    const d = details as CeaDetails;
    academicYear = d.academicYear;
    childRef = normChildRef(d.childRef);
    const perChild = val(need(rules, "CEA_PER_CHILD_ANNUAL", payLevel));
    const hostelCap = val(need(rules, "CEA_HOSTEL_PER_CHILD_ANNUAL", payLevel));
    const maxChildren = Number(val(need(rules, "CEA_MAX_CHILDREN", payLevel)));
    if (prior.ceaThisChildInYear > 0) issues.push({ code: "CEA_DUPLICATE", message: `a CEA claim for ${d.childRef} is already on file for ${d.academicYear}` });
    if (prior.ceaOtherChildrenInYear >= maxChildren) issues.push({ code: "CEA_MAX_CHILDREN_REACHED", message: `CEA is admissible for at most ${maxChildren} children per academic year` });
    const tuition = BigInt(d.tuitionFeesMinor);
    const hostel = BigInt(d.hostelExpenseMinor);
    lines.push({ label: `CEA tuition, ${d.childRef}`, claimedMinor: fmt(tuition), allowedMinor: fmt(min(tuition, perChild)), rule: `CEA_PER_CHILD_ANNUAL ${fmt(perChild)}` });
    if (hostel > 0n) lines.push({ label: `Hostel subsidy, ${d.childRef}`, claimedMinor: fmt(hostel), allowedMinor: fmt(min(hostel, hostelCap)), rule: `CEA_HOSTEL_PER_CHILD_ANNUAL ${fmt(hostelCap)}` });
    const allowed = min(tuition, perChild) + (hostel > 0n ? min(hostel, hostelCap) : 0n);
    return finish(tuition + hostel, allowed, lines, blockYear, academicYear, childRef, issues, entitledClass);
  }

  const d = details as TadaDetails;
  const days = inclusiveDays(d.tourFrom, d.tourTo);
  if (days < 1) issues.push({ code: "TOUR_DATES_INVALID", message: "the tour end date is before its start date" });
  if (days >= 1 && d.nights > days) issues.push({ code: "NIGHTS_EXCEED_DAYS", message: `${d.nights} nights cannot exceed the ${days} days of the tour` });
  const safeDays = BigInt(Math.max(days, 0));
  const da = val(need(rules, "TADA_DAILY_ALLOWANCE", payLevel));
  const lodgeCap = val(need(rules, "TADA_LODGING_CAP_PER_NIGHT", payLevel));
  const daClaimed = BigInt(d.dailyAllowanceClaimedMinor);
  const fare = BigInt(d.fareMinor);
  const lodging = BigInt(d.lodgingMinor);
  const daAllowed = min(daClaimed, da * safeDays);
  const lodgeAllowed = min(lodging, lodgeCap * BigInt(d.nights));
  lines.push({ label: `Daily allowance, ${days} day(s)`, claimedMinor: fmt(daClaimed), allowedMinor: fmt(daAllowed), rule: `TADA_DAILY_ALLOWANCE ${fmt(da)}/day (level ${payLevel})` });
  lines.push({ label: "Travel fare (actuals, entitled class)", claimedMinor: fmt(fare), allowedMinor: fmt(fare), rule: "actual fare on verification" });
  lines.push({ label: `Lodging, ${d.nights} night(s)`, claimedMinor: fmt(lodging), allowedMinor: fmt(lodgeAllowed), rule: `TADA_LODGING_CAP_PER_NIGHT ${fmt(lodgeCap)}` });
  return finish(daClaimed + fare + lodging, daAllowed + fare + lodgeAllowed, lines, blockYear, academicYear, childRef, issues, entitledClass);
}

function finish(
  claimed: bigint, entitlement: bigint, lines: EntitlementLine[], blockYear: string | null, academicYear: string | null,
  childRef: string | null, issues: EntitlementResult["issues"], entitledClass: string | null,
): EntitlementResult {
  return { claimedMinor: claimed, entitlementMinor: entitlement, lines, blockYear, academicYear, childRef, issues, entitledClass };
}

/**
 * Independent verification: the officer who SUBMITTED the claim, and the employee it is FOR, may not verify it.
 */
export function decideClaimVerify(
  claim: { status: string; submittedBy: string; employeeId: string },
  actorId: string,
  actorEmployeeId: string | null,
): { allowed: true } | { allowed: false; status: 403 | 409; code: "SELF_VERIFY_FORBIDDEN" | "CLAIM_NOT_SUBMITTED"; message: string } {
  if (claim.submittedBy === actorId || (actorEmployeeId !== null && actorEmployeeId === claim.employeeId)) {
    return { allowed: false, status: 403, code: "SELF_VERIFY_FORBIDDEN", message: "a claim must be verified by someone other than the officer who submitted it or the claimant" };
  }
  if (claim.status !== "submitted") {
    return { allowed: false, status: 409, code: "CLAIM_NOT_SUBMITTED", message: `claim in status '${claim.status}' cannot be verified` };
  }
  return { allowed: true };
}

/**
 * Maker-checker on sanction: the officer who SUBMITTED the claim and the employee it is FOR may not sanction it.
 * Verification (status 'verified') must precede sanction.
 */
export function decideClaimSanction(
  claim: { status: string; submittedBy: string; employeeId: string },
  actorId: string,
  actorEmployeeId: string | null,
): { allowed: true } | { allowed: false; status: 403 | 409; code: "SELF_SANCTION_FORBIDDEN" | "CLAIM_NOT_VERIFIED"; message: string } {
  if (claim.submittedBy === actorId || (actorEmployeeId !== null && actorEmployeeId === claim.employeeId)) {
    return { allowed: false, status: 403, code: "SELF_SANCTION_FORBIDDEN", message: "a claim must be sanctioned by someone other than the claimant" };
  }
  if (claim.status !== "verified") {
    return { allowed: false, status: 409, code: "CLAIM_NOT_VERIFIED", message: `claim in status '${claim.status}' cannot be sanctioned (it must be verified first)` };
  }
  return { allowed: true };
}

/** The tax view of an LTC payment, reusing the existing Sec 10(5) rule rather than re-deriving it. */
export function ltcTaxExemption(a: { approvedFareMinor: bigint; entitlementMinor: bigint; ltcType: "hometown" | "all_india"; blockYear: string; usedInBlock: number }) {
  return computeLtcExemption(a);
}

export const REIMBURSEMENT_CATEGORY: Record<ClaimType, "lta" | "medical" | "travel" | "other"> = {
  ltc: "lta", medical: "medical", cea: "other", tada: "travel",
};
