/**
 * Claim entitlement slabs by 7th-CPC pay level (1-18).
 *
 * OWNER DECISION REQUIRED: every amount below is a PROVISIONAL, INDICATIVE default shaped like the Central
 * Government rules (LTC fare by entitled class, CEA Rs 2,250/month per child for at most two children,
 * CGHS ward entitlement, TA/DA by pay band) but NOT sourced from a confirmed office memorandum, and these
 * figures are revised by OM. A tenant must ratify or replace a rule through PUT /v1/payroll/claim-rules/:code
 * (claims.entitlement_overrides); an override replaces ALL default rows of that rule code. Until then every
 * computed entitlement carries `provisional: true`.
 *
 * Money is bigint paise. `value` is paise for money rules and a plain count for *_LIMIT / *_MAX_* rules.
 */
export interface EntitlementRule {
  ruleCode: string;
  payLevelFrom: number;
  payLevelTo: number;
  value: bigint | null;
  textValue: string | null;
}

/** Pay-level bands the defaults are written against (7th CPC matrix). */
export const PAY_BANDS: ReadonlyArray<readonly [number, number]> = [[1, 5], [6, 8], [9, 11], [12, 13], [14, 18]];

const rupees = (r: number): bigint => BigInt(r) * 100n;

function banded(ruleCode: string, money: number[] | null, text: string[] | null): EntitlementRule[] {
  return PAY_BANDS.map(([from, to], i) => ({
    ruleCode, payLevelFrom: from, payLevelTo: to,
    value: money ? rupees(money[i]!) : null, textValue: text ? text[i]! : null,
  }));
}

function flat(ruleCode: string, value: bigint): EntitlementRule[] {
  return [{ ruleCode, payLevelFrom: 1, payLevelTo: 18, value, textValue: null }];
}

export const RULE_CODES = [
  "LTC_FARE_CAP_HOMETOWN", "LTC_FARE_CAP_ALL_INDIA", "LTC_CLASS", "LTC_MAX_TRAVELLERS",
  "LTC_BLOCK_LIMIT_HOMETOWN", "LTC_BLOCK_LIMIT_ALL_INDIA",
  "MEDICAL_WARD", "MEDICAL_PER_CLAIM_CAP",
  "CEA_PER_CHILD_ANNUAL", "CEA_HOSTEL_PER_CHILD_ANNUAL", "CEA_MAX_CHILDREN",
  "TADA_DAILY_ALLOWANCE", "TADA_LODGING_CAP_PER_NIGHT",
] as const;
export type RuleCode = (typeof RULE_CODES)[number];

export const DEFAULT_ENTITLEMENT_RULES: readonly EntitlementRule[] = [
  // LTC: per traveller, for the round trip, by entitled class of travel.
  ...banded("LTC_FARE_CAP_HOMETOWN", [4500, 7500, 11000, 14500, 18000], null),
  ...banded("LTC_FARE_CAP_ALL_INDIA", [9500, 16000, 24000, 32000, 48000], null),
  ...banded("LTC_CLASS", null, ["Sleeper / second class", "AC 3-tier / AC chair car", "AC 2-tier", "AC 1st class / Rajdhani-Shatabdi executive", "Air economy"]),
  ...flat("LTC_MAX_TRAVELLERS", 5n),
  // Journeys per 4-year block (2022-25, 2026-29 ...).
  ...flat("LTC_BLOCK_LIMIT_HOMETOWN", 2n),
  ...flat("LTC_BLOCK_LIMIT_ALL_INDIA", 1n),
  // Medical: ward entitlement by pay level (CGHS shape); no per-claim cap by default (actuals, verified).
  ...banded("MEDICAL_WARD", null, ["General ward", "Semi-private ward", "Semi-private ward", "Private ward", "Private ward"]),
  // CEA: Rs 27,000 per child per academic year (2,250 x 12); hostel subsidy Rs 81,000; two children.
  ...flat("CEA_PER_CHILD_ANNUAL", rupees(27_000)),
  ...flat("CEA_HOSTEL_PER_CHILD_ANNUAL", rupees(81_000)),
  ...flat("CEA_MAX_CHILDREN", 2n),
  // TA/DA: daily allowance per day of tour and lodging ceiling per night, by pay band.
  ...banded("TADA_DAILY_ALLOWANCE", [500, 750, 900, 1000, 1200], null),
  ...banded("TADA_LODGING_CAP_PER_NIGHT", [1500, 2500, 3500, 5000, 7500], null),
];

/** A tenant's override of a rule code REPLACES all default rows of that code; other codes keep their defaults. */
export function effectiveRules(overrides: readonly EntitlementRule[]): EntitlementRule[] {
  const overridden = new Set(overrides.map((o) => o.ruleCode));
  return [...DEFAULT_ENTITLEMENT_RULES.filter((d) => !overridden.has(d.ruleCode)), ...overrides];
}

export function findRule(rules: readonly EntitlementRule[], code: RuleCode, payLevel: number): EntitlementRule | null {
  return rules.find((r) => r.ruleCode === code && payLevel >= r.payLevelFrom && payLevel <= r.payLevelTo) ?? null;
}

/** True while the rules in force for this tenant are still the unratified code defaults. */
export function rulesProvisional(overrides: readonly EntitlementRule[], codes: readonly RuleCode[]): boolean {
  const overridden = new Set(overrides.map((o) => o.ruleCode));
  return codes.some((c) => !overridden.has(c));
}
