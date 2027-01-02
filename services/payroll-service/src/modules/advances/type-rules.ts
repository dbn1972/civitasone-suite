/**
 * Government advance types and their rules.
 *
 * OWNER DECISION REQUIRED: every value below is a PROVISIONAL default, modelled on the shape of the
 * Central Government advance rules (HBA: 34 x basic pay capped at a rupee ceiling, principal recovered
 * in up to 180 instalments and then interest in up to 60; festival advance interest-free, 10
 * instalments ...). None of it is a confirmed CivitasOne / tenant policy: the rates and limits move by
 * Finance Ministry office memorandum. A tenant must ratify or replace a type through
 * PUT /v1/payroll/advance-types/:code (loans.advance_type_overrides), which replaces the default
 * WHOLESALE. Until then `provisional: true` is shown to the caller.
 *
 * All money is bigint paise; the rate is annual, in basis points.
 */
export const ADVANCE_TYPE_CODES = ["hba", "vehicle", "computer", "festival", "generic"] as const;
export type AdvanceTypeCode = (typeof ADVANCE_TYPE_CODES)[number];

export interface AdvanceTypeRule {
  code: string;
  name: string;
  interestBearing: boolean;
  /** Annual simple interest on the reducing principal balance, basis points (710 = 7.10%). 0 = interest-free. */
  interestRateBps: number;
  /** Absolute cap on the sanctioned principal, paise; null = none. */
  maxPrincipalMinor: bigint | null;
  /** Cap as a multiple of the employee's basic pay (HBA: 34 months); null = none. */
  maxBasicMultiple: number | null;
  maxPrincipalInstalments: number;
  /** Interest is recovered AFTER the principal, in at most this many instalments; 0 for interest-free types. */
  maxInterestInstalments: number;
  /** An employee may hold only one active advance of the type at a time. */
  oneActivePerType: boolean;
  active: boolean;
  /** true while the row is a code default nobody has ratified. */
  provisional: boolean;
}

const rupees = (r: number): bigint => BigInt(r) * 100n;

export const DEFAULT_ADVANCE_TYPES: Readonly<Record<AdvanceTypeCode, AdvanceTypeRule>> = {
  hba: {
    code: "hba", name: "House Building Advance", interestBearing: true, interestRateBps: 710,
    maxPrincipalMinor: rupees(2_500_000), maxBasicMultiple: 34,
    maxPrincipalInstalments: 180, maxInterestInstalments: 60, oneActivePerType: true, active: true, provisional: true,
  },
  vehicle: {
    code: "vehicle", name: "Vehicle / Conveyance Advance", interestBearing: true, interestRateBps: 800,
    maxPrincipalMinor: rupees(750_000), maxBasicMultiple: 24,
    maxPrincipalInstalments: 60, maxInterestInstalments: 20, oneActivePerType: true, active: true, provisional: true,
  },
  computer: {
    code: "computer", name: "Personal Computer Advance", interestBearing: false, interestRateBps: 0,
    maxPrincipalMinor: rupees(50_000), maxBasicMultiple: null,
    maxPrincipalInstalments: 10, maxInterestInstalments: 0, oneActivePerType: true, active: true, provisional: true,
  },
  festival: {
    code: "festival", name: "Festival Advance", interestBearing: false, interestRateBps: 0,
    maxPrincipalMinor: rupees(10_000), maxBasicMultiple: null,
    maxPrincipalInstalments: 10, maxInterestInstalments: 0, oneActivePerType: true, active: true, provisional: true,
  },
  generic: {
    code: "generic", name: "General Advance", interestBearing: false, interestRateBps: 0,
    maxPrincipalMinor: rupees(50_000), maxBasicMultiple: 3,
    maxPrincipalInstalments: 12, maxInterestInstalments: 0, oneActivePerType: false, active: true, provisional: true,
  },
};

export function isAdvanceTypeCode(code: string): code is AdvanceTypeCode {
  return (ADVANCE_TYPE_CODES as readonly string[]).includes(code);
}
