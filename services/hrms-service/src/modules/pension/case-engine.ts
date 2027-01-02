/**
 * Pension case engine -- pure, no DB, no I/O. Builds on engine.ts (computePension) and does not redo its
 * arithmetic: the superannuation figures, the commutation table, the DCRG (gratuity) rules and the family-pension
 * rates all come from there. What this file adds is the END-TO-END shape of a retirement case:
 *
 *  - retirement types: superannuation | voluntary | premature (eligibility + how the pension is measured);
 *  - commutation and its restoration after 15 years (`pensionPayableOn`);
 *  - family pension: enhanced -> normal transition (`familyPensionOn`);
 *  - pension revision on a pay-commission event (`revisePension`);
 *  - PPO numbering (`formatPpoNumber`).
 *
 * All money is BIGINT PAISE. Fractions are applied once, at the edge, with half-up rounding.
 *
 * OWNER DECISIONS embedded as named constants below (flag, do not silently change):
 *  - how a voluntary / premature pension is measured (here: proportionate to qualifying service over 33 years,
 *    i.e. 50% x min(QS half-years + weightage, 66) / 66);
 *  - the weightage on voluntary retirement (here: up to 5 years, capped at the years left to superannuation,
 *    counted for PENSION only -- not for DCRG);
 *  - the minimum qualifying service (voluntary 20 years, premature 10 years).
 */
import {
  computePension, elEncashment, ageAt, MAX_QUALIFYING_HALF_YEARS, COMMUTATION_RESTORE_YEARS,
  FAMILY_PENSION_ENHANCED_MAX_YEARS, FAMILY_PENSION_ENHANCED_MAX_AGE, FAMILY_PENSION_NORMAL_PCT, FAMILY_PENSION_ENHANCED_PCT,
  type PensionInput, type PensionResult,
} from "./engine.js";

export type RetirementType = "superannuation" | "voluntary" | "premature";
export const RETIREMENT_TYPES: readonly RetirementType[] = ["superannuation", "voluntary", "premature"];

export const SUPERANNUATION_AGE = 60;
export const VOLUNTARY_MIN_QUALIFYING_YEARS = 20;
export const PREMATURE_MIN_QUALIFYING_YEARS = 10;
export const VOLUNTARY_WEIGHTAGE_YEARS = 5;

const iso = (d: Date): string => d.toISOString().slice(0, 10);

/** Add whole years to an ISO date (29 Feb rolls to 28 Feb). */
export function addYears(dateISO: string, years: number): string {
  const d = new Date(`${dateISO.slice(0, 10)}T00:00:00Z`);
  const y = d.getUTCFullYear() + years;
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(day, last))));
}

/** Date of superannuation: the last day of the month in which the employee attains `age` (FR 56; born on the 1st: the preceding month). */
export function superannuationDateOf(dateOfBirth: string, age = SUPERANNUATION_AGE): string {
  const [y, m, d] = dateOfBirth.slice(0, 10).split("-").map(Number) as [number, number, number];
  const ry = y + age;
  const lastDay = (yy: number, mm: number): number => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  if (d === 1) return m === 1 ? `${ry - 1}-12-31` : iso(new Date(Date.UTC(ry, m - 2, lastDay(ry, m - 1))));
  return iso(new Date(Date.UTC(ry, m - 1, lastDay(ry, m))));
}

function monthsBetween(fromISO: string, toISO: string): number {
  const a = new Date(`${fromISO.slice(0, 10)}T00:00:00Z`);
  const b = new Date(`${toISO.slice(0, 10)}T00:00:00Z`);
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) m -= 1;
  return Math.max(0, m);
}

/** Half-up rounding of paise x (num / den) on BigInt, never via floats. */
export function mulDivHalfUp(valueMinor: bigint, num: bigint, den: bigint): bigint {
  if (den === 0n) throw new RangeError("mulDivHalfUp: zero denominator");
  const n = valueMinor * num;
  return (n * 2n + den) / (den * 2n);
}

export interface CaseInput extends PensionInput {
  retirementType: RetirementType;
  /** Days of EL at retirement (0 when none). */
  elBalanceDays?: number;
  /** Days of EL the tenant's effective-dated EL policy allows to be encashed on this date (0 = not encashable). */
  elEncashmentCapDays?: number;
}

export interface CaseBenefits {
  retirementType: RetirementType;
  eligible: boolean;
  ineligibleReason: string | null;
  warnings: string[];
  definedBenefit: boolean;
  qualifyingHalfYears: number;
  weightageHalfYears: number;
  qualifyingYears: number;
  /** 50% x fraction of average emoluments, paise per month (0 when ineligible). */
  monthlyPensionMinor: bigint;
  commutePct: number;
  commutedMonthlyMinor: bigint;
  commutedValueMinor: bigint;
  residualPensionMinor: bigint;
  commutationFactor: number;
  /** The date the commuted portion is restored to the monthly pension (retirement + 15 years). */
  commutationRestoreOn: string;
  /** DCRG -- taken from the existing gratuity rules in engine.ts, untouched. */
  dcrgMinor: bigint;
  dcrgCappedBy: string;
  elEncashmentMinor: bigint;
  familyPensionNormalMinor: bigint;
  familyPensionEnhancedMinor: bigint;
  avgEmolumentsMinor: bigint;
  pensionRule: string;
  /** The full untouched engine result, for the audit trail. */
  base: PensionResult;
}

/**
 * Compute a retirement case. Superannuation is EXACTLY computePension (same flat-50% rule, same DCRG); voluntary
 * and premature measure the pension proportionately by scaling the emoluments fed to computePension, so commutation,
 * DCRG and family pension keep coming from one implementation.
 */
export function computeCaseBenefits(input: CaseInput): CaseBenefits {
  const warnings: string[] = [];
  const firstPass = computePension(input);
  const actualHalf = firstPass.qualifying.halfYears;
  const actualYears = firstPass.qualifying.years;
  const restoreOn = addYears(input.retirementDate, COMMUTATION_RESTORE_YEARS);

  let weightageHalf = 0;
  let eligible = true;
  let reason: string | null = null;
  let scaled: PensionInput = { ...input };
  let rule = firstPass.pensionRule;

  if (!firstPass.definedBenefit) {
    eligible = false;
    reason = firstPass.note ?? "no defined-benefit pension under this scheme";
  } else if (input.retirementType === "superannuation") {
    if (!firstPass.pensionEligible) { eligible = false; reason = "qualifying service below the 10-year minimum for a superannuation pension"; }
    if (input.dateOfBirth && input.retirementDate < superannuationDateOf(input.dateOfBirth)) {
      warnings.push(`retirement date ${input.retirementDate} is before the date of superannuation ${superannuationDateOf(input.dateOfBirth)}; a superannuation case normally falls on that date`);
    }
  } else {
    const minYears = input.retirementType === "voluntary" ? VOLUNTARY_MIN_QUALIFYING_YEARS : PREMATURE_MIN_QUALIFYING_YEARS;
    if (actualYears < minYears) {
      eligible = false;
      reason = `${input.retirementType} retirement needs at least ${minYears} years of qualifying service (has ${actualYears})`;
    }
    if (input.retirementType === "voluntary" && input.dateOfBirth) {
      const monthsLeft = monthsBetween(input.retirementDate, superannuationDateOf(input.dateOfBirth));
      weightageHalf = Math.floor(Math.min(VOLUNTARY_WEIGHTAGE_YEARS * 12, monthsLeft) / 6);
    } else if (input.retirementType === "voluntary") {
      warnings.push("date of birth unknown: no weightage applied to the voluntary-retirement qualifying service");
    }
    const totalHalf = Math.min(MAX_QUALIFYING_HALF_YEARS, actualHalf + weightageHalf);
    // Proportionate pension: 50% x totalHalf / 66 of average emoluments. computePension yields 50% of whatever
    // average it is given, so scale the average by totalHalf / 66 (half-up, in paise).
    const baseAvg = input.avgEmolumentsMinor ?? firstPass.emolumentsBasicPlusDaMinor;
    scaled = { ...input, avgEmolumentsMinor: mulDivHalfUp(baseAvg, BigInt(totalHalf), BigInt(MAX_QUALIFYING_HALF_YEARS)) };
    rule = `${input.retirementType} retirement: pension = 50% of average emoluments x ${totalHalf}/${MAX_QUALIFYING_HALF_YEARS} half-years of qualifying service`
      + (weightageHalf > 0 ? ` (includes ${weightageHalf / 2} years weightage)` : "") + " [owner decision: proportionate measure]";
  }

  // An 'ineligible' case keeps the DCRG etc. out: only a defined-benefit, eligible case carries amounts.
  const res = eligible ? computePension(scaled) : firstPass;
  const z = 0n;
  const enc = elEncashmentFor(input);
  return {
    retirementType: input.retirementType, eligible, ineligibleReason: reason, warnings,
    definedBenefit: firstPass.definedBenefit,
    qualifyingHalfYears: actualHalf, weightageHalfYears: weightageHalf, qualifyingYears: actualYears,
    monthlyPensionMinor: eligible ? res.monthlyPensionMinor : z,
    commutePct: res.commutation.commutePct,
    commutedMonthlyMinor: eligible ? res.commutation.commutedMonthlyPensionMinor : z,
    commutedValueMinor: eligible ? res.commutation.commutedValueMinor : z,
    residualPensionMinor: eligible ? res.commutation.residualMonthlyPensionMinor : z,
    commutationFactor: res.commutation.factor,
    commutationRestoreOn: restoreOn,
    dcrgMinor: eligible ? res.dcrg.payableMinor : z, dcrgCappedBy: res.dcrg.cappedBy,
    elEncashmentMinor: enc,
    familyPensionNormalMinor: eligible ? res.familyPension.normalMinor : z,
    familyPensionEnhancedMinor: eligible ? res.familyPension.enhancedMinor : z,
    avgEmolumentsMinor: res.avgEmolumentsMinor,
    pensionRule: rule,
    base: res,
  };
}

function elEncashmentFor(input: CaseInput): bigint {
  const days = Math.max(0, input.elBalanceDays ?? 0);
  const cap = input.elEncashmentCapDays;
  if (cap !== undefined && cap <= 0) return 0n;
  return elEncashment(input.lastBasicMinor, input.daRatePct, days, cap);
}

export interface PayableOn { phase: "reduced" | "restored"; monthlyMinor: bigint; restoreOn: string }

/** What is payable each month on `asOf`: the residual pension until the restoration date, the full pension from it (CCS: 15 years). */
export function pensionPayableOn(b: Pick<CaseBenefits, "monthlyPensionMinor" | "residualPensionMinor" | "commutationRestoreOn" | "commutedValueMinor">, asOf: string): PayableOn {
  const restored = b.commutedValueMinor === 0n || asOf.slice(0, 10) >= b.commutationRestoreOn;
  return { phase: restored ? "restored" : "reduced", monthlyMinor: restored ? b.monthlyPensionMinor : b.residualPensionMinor, restoreOn: b.commutationRestoreOn };
}

export interface FamilyPensionView {
  phase: "enhanced" | "normal";
  monthlyMinor: bigint;
  /** Last day of the enhanced rate: the earlier of 7 years from death and the deceased's 67th birthday. */
  enhancedUntil: string;
}

/** Enhanced (50% of last basic) until the earlier of 7 years from death / age 67 of the deceased; normal (30%) after. */
export function enhancedUntilDate(deathDate: string, deceasedDob: string | null): string {
  const sevenYears = addYears(deathDate, FAMILY_PENSION_ENHANCED_MAX_YEARS);
  if (!deceasedDob) return sevenYears;
  const sixtySeven = addYears(deceasedDob, FAMILY_PENSION_ENHANCED_MAX_AGE);
  return sixtySeven < sevenYears ? sixtySeven : sevenYears;
}

export function familyPensionOn(input: { deathDate: string; deceasedDob: string | null; lastBasicMinor: bigint }, asOf: string): FamilyPensionView {
  const enhancedUntil = enhancedUntilDate(input.deathDate, input.deceasedDob);
  const enhanced = asOf.slice(0, 10) <= enhancedUntil;
  const pct = BigInt(enhanced ? FAMILY_PENSION_ENHANCED_PCT : FAMILY_PENSION_NORMAL_PCT);
  return { phase: enhanced ? "enhanced" : "normal", monthlyMinor: mulDivHalfUp(input.lastBasicMinor, pct, 100n), enhancedUntil };
}

export { ageAt };

/** Fitment factor is carried in basis points of 1.00 (2.57 -> 25700) so revision stays in exact integer arithmetic. */
export function revisePension(amountMinor: bigint, fitmentFactorBps: number): bigint {
  if (!Number.isInteger(fitmentFactorBps) || fitmentFactorBps <= 0) throw new RangeError("fitment factor must be a positive integer (basis points of 1.00)");
  return mulDivHalfUp(amountMinor, BigInt(fitmentFactorBps), 10000n);
}

/** "PPO/<year>/<6-digit seq>" -- the sequence is allocated per tenant and year by the consumer. */
export function formatPpoNumber(year: number, seq: number): string {
  return `PPO/${year}/${String(seq).padStart(6, "0")}`;
}
