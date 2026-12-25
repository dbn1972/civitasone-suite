/**
 * Pure income-tax engine — shared by the tax routes and the payroll run
 * (monthly TDS spread). FY-aware regime slabs, 87A rebate, surcharge + marginal
 * relief, 4% cess, and Sec 288A/288B rounding.
 *
 * P2: slabs / surcharge / rebate / standard-deduction are now CONFIG-DRIVEN and
 * FY-versioned, sourced from `payroll.tax_slab_config` (see loadTaxConfig()).
 * An UNCONFIGURED (regime, FY) raises UnconfiguredFyError instead of silently
 * falling back to a wrong year. Callers must loadTaxConfig() once at boot
 * (worker + HTTP app) before invoking compute paths.
 *
 * DOM-008 (completing #1117): also tenant-overridable, mirroring the
 * platform-default-sentinel + tenant-override pattern PR #1117 built for
 * PF/EPS/ESI/80C/80D (statutory.statutory_config / domain.ts's
 * resolveStatutoryConfig()). Every public function below takes an OPTIONAL
 * trailing `tenantId`, defaulting to PLATFORM_DEFAULT_TENANT_ID — omitting it
 * (every pre-existing caller and test) resolves exactly as before. When a
 * tenantId IS supplied, getTaxConfig() prefers that tenant's own (regime, FY)
 * row and falls back to the platform default's row for the same (regime,
 * FY) — no separate effective-dating is needed here because (regime, FY)
 * IS the effective-dating axis for income-tax slabs.
 *
 * DOM-014: slab / rebate / surcharge / marginal-relief / cess were previously
 * computed as `Math.round(rupees * floatRate)` — floating-point rupee
 * arithmetic, the same class of bug the finance gl-service comment at
 * `gl/queries.ts:71` warns against (dividing a float-converted paise value
 * by 100 ... float-precision loss"). computeTax() keeps its existing Number-rupees public signature
 * (every caller — routes.ts, form16.ts, fnf/domain.ts — and the pinned tests
 * in engine-money.test.ts depend on it, and no real (regime, FY) slab table
 * comes close to Number.MAX_SAFE_INTEGER rupees), but every internal step now
 * computes in bigint paise using integer basis-point rates (`bpsOf`) and
 * round-half-up minor-unit rounding (`roundRupeeMinor` / `roundTenRupeesMinor`),
 * so no slab/surcharge/cess amount is ever produced by float multiplication.
 * `monthlyTdsMinor`, `annualTaxFromTaxableMinor` and `trueUpTdsMinor` (which
 * convert bigint paise down to the engine's rupee inputs, or bigint TDS
 * spreads) are converted the same way.
 */
import { toSafeInt } from "../../shared/money.js";
export const PLATFORM_DEFAULT_TENANT_ID = "00000000-0000-0000-0000-000000000000";
export interface TaxSlab { from: number; to: number; rate: number }
export type Regime = "old" | "new";

/** A surcharge band: applies `rate` when total income exceeds `above` rupees. */
export interface SurchargeBand { above: number; rate: number }

/** Full per-(regime,FY) tax configuration. */
export interface FyTaxConfig {
  slabs: TaxSlab[];
  stdDeduction: number;        // rupees
  rebateIncomeCap: number;     // 87A: taxable <= cap -> rebate
  rebateMax: number;           // 87A: max rebate (rupees)
  surchargeBands: SurchargeBand[];
  /**
   * T-STAT F01: s.87A marginal relief above `rebateIncomeCap` -- the tax
   * before cess may not exceed (total income - rebateIncomeCap). The proviso
   * applies to the new regime u/s 115BAC(1A) (Finance Act 2023, extended to
   * the Rs 12 lakh limit by the Finance Act 2025) and never to the old
   * regime. Optional: omitted == the statutory default (new regime from FY
   * 2023-24, when the proviso was introduced: on; old regime and earlier
   * new-regime years: off). The relief threshold is always the rebateIncomeCap of the
   * same FY row, so a re-configured FY moves it together with the rebate limit.
   */
  rebateMarginalRelief?: boolean;
}

/** Thrown when a (regime, FY) has no configured slabs - caller must reject, not guess. */
export class UnconfiguredFyError extends Error {
  constructor(public regime: Regime, public startYear: number) {
    super(`no tax configuration for regime '${regime}' FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}; configure payroll.tax_slab_config before computing tax`);
    this.name = "UnconfiguredFyError";
  }
}

// In-memory registry: key `${tenantId}:${regime}:${startYear}` -> FyTaxConfig.
// `tenantId` is always PLATFORM_DEFAULT_TENANT_ID for a platform-default row.
const REGISTRY = new Map<string, FyTaxConfig>();
const key = (tenantId: string, regime: Regime, startYear: number) => `${tenantId}:${regime}:${startYear}`;

/**
 * Register/overwrite a single (tenantId, regime, FY) config (used by the DB
 * loader and tests). `tenantId` defaults to the platform default so every
 * pre-DOM-008 call site (registering the global config) is unchanged.
 */
export function registerTaxConfig(regime: Regime, startYear: number, cfg: FyTaxConfig, tenantId: string = PLATFORM_DEFAULT_TENANT_ID): void {
  REGISTRY.set(key(tenantId, regime, startYear), cfg);
}

/** True once at least one config has been registered. */
export function isTaxConfigLoaded(): boolean {
  return REGISTRY.size > 0;
}

/**
 * Look up config: the tenant's own (regime, FY) row wins if registered, else
 * the platform default's row for that same (regime, FY), else
 * UnconfiguredFyError. Omitting `tenantId` (or passing the platform-default
 * sentinel) looks up only the platform default, byte-identical to pre-DOM-008
 * behaviour.
 */
export function getTaxConfig(regime: Regime, startYear: number, tenantId: string = PLATFORM_DEFAULT_TENANT_ID): FyTaxConfig {
  if (tenantId !== PLATFORM_DEFAULT_TENANT_ID) {
    const tenantCfg = REGISTRY.get(key(tenantId, regime, startYear));
    if (tenantCfg) return tenantCfg;
  }
  const cfg = REGISTRY.get(key(PLATFORM_DEFAULT_TENANT_ID, regime, startYear));
  if (!cfg) throw new UnconfiguredFyError(regime, startYear);
  return cfg;
}

export function slabsFor(regime: Regime, startYear: number, tenantId: string = PLATFORM_DEFAULT_TENANT_ID): TaxSlab[] {
  return getTaxConfig(regime, startYear, tenantId).slabs;
}

export function stdDeduction(regime: Regime, startYear: number, tenantId: string = PLATFORM_DEFAULT_TENANT_ID): number {
  return getTaxConfig(regime, startYear, tenantId).stdDeduction;
}

// ─────────────────────── DOM-014: exact bigint-minor-unit helpers ───────────────────────

/**
 * A slab/surcharge/cess `rate` (e.g. 0.30, 0.04) as integer basis points
 * (e.g. 3000n, 400n). Config rates are at most 4 decimal digits (percentages
 * to 2dp), so this round-trips exactly — no rate in `payroll.tax_slab_config`
 * or the seeded test fixtures needs finer resolution.
 */
function bpsOf(rate: number): bigint {
  return BigInt(Math.round(rate * 10000));
}

/** Round bigint paise to the nearest rupee (100 paise), half-up, symmetric on sign. */
export function roundRupeeMinor(x: bigint): bigint {
  if (x < 0n) return -roundRupeeMinor(-x);
  return ((x + 50n) / 100n) * 100n;
}

/** Round bigint paise to the nearest 10 rupees (1000 paise) — Sec 288A/288B. */
export function roundTenRupeesMinor(x: bigint): bigint {
  if (x < 0n) return -roundTenRupeesMinor(-x);
  return ((x + 500n) / 1000n) * 1000n;
}

/**
 * Round-half-up bigint division (both operands positive), returned as bigint.
 * Exported (LOW, payroll-calc audit) so other modules needing a "round this
 * bigint-paise amount to the nearest paisa/rupee after dividing" step (e.g.
 * payroll/domain.ts's monthsRemaining-omitted TDS fallback) can reuse the
 * exact same rounding this file already uses, instead of a second
 * independently-truncating implementation.
 */
export function divRoundBig(a: bigint, b: bigint): bigint {
  return (a + b / 2n) / b;
}

const maxBig = (a: bigint, b: bigint): bigint => (a > b ? a : b);
const minBig = (a: bigint, b: bigint): bigint => (a < b ? a : b);

/**
 * Progressive slab tax over `taxableIncomeMinor` (paise), exact bigint
 * arithmetic throughout — no `Math.round(rupees * floatRate)`. Each slab's
 * tax is rounded to the nearest paisa before summing (bigint addition never
 * accumulates error, so this is strictly more precise than the previous
 * float-sum-then-round-once approach), then the total is rounded to the
 * nearest rupee by the caller exactly as before.
 */
function slabTax(taxableIncomeMinor: bigint, slabs: TaxSlab[]): { taxMinor: bigint; breakdown: Array<{ slab: string; taxableAmount: number; tax: number }> } {
  let remaining = taxableIncomeMinor, totalMinor = 0n;
  const breakdown: Array<{ slab: string; taxableAmount: number; tax: number }> = [];
  for (const s of slabs) {
    if (remaining <= 0n) break;
    const fromMinor = BigInt(s.from) * 100n;
    const widthMinor = s.to === Infinity ? remaining : BigInt(s.to) * 100n - fromMinor;
    const inSlabMinor = minBig(remaining, widthMinor);
    const bps = bpsOf(s.rate);
    const slabTaxMinor = divRoundBig(inSlabMinor * bps, 10000n);
    totalMinor += slabTaxMinor;
    breakdown.push({
      slab: s.to === Infinity ? `>${(s.from / 100000).toFixed(0)}L` : `${(s.from / 100000).toFixed(1)}L-${(s.to / 100000).toFixed(1)}L`,
      taxableAmount: toSafeInt(inSlabMinor / 100n),
      tax: toSafeInt(roundRupeeMinor(slabTaxMinor) / 100n),
    });
    remaining -= inSlabMinor;
  }
  return { taxMinor: totalMinor, breakdown };
}

/**
 * s.87A rebate, including (T-STAT F01) the marginal relief of its proviso:
 * at or below the configured income cap the rebate is min(tax, rebateMax);
 * just above it, where marginal relief applies to the regime, the rebate is
 * whatever brings the tax before cess down to (income - cap) -- so a Rs 10,000
 * excess over Rs 12,00,000 can never cost more than Rs 10,000 of tax. Past the
 * crossover (about Rs 12,70,588 on the FY 2025-26 / 2026-27 slabs) the slab
 * tax is already below the excess and no rebate applies.
 */
function rebate87A(taxableIncomeMinor: bigint, baseTaxMinor: bigint, cfg: FyTaxConfig, regime: Regime, startYear: number): bigint {
  const capMinor = BigInt(cfg.rebateIncomeCap) * 100n;
  if (taxableIncomeMinor <= capMinor) return minBig(baseTaxMinor, BigInt(cfg.rebateMax) * 100n);
  const marginalRelief = cfg.rebateMarginalRelief ?? (regime === "new" && startYear >= 2023);
  if (!marginalRelief || capMinor <= 0n) return 0n;
  const excessMinor = taxableIncomeMinor - capMinor;
  return baseTaxMinor > excessMinor ? baseTaxMinor - excessMinor : 0n;
}

/** Highest applicable surcharge rate (as bigint basis points) for total income. */
function surchargeRateBps(totalIncomeMinor: bigint, bands: SurchargeBand[]): bigint {
  let bps = 0n;
  for (const b of bands) {
    if (totalIncomeMinor > BigInt(b.above) * 100n) bps = bpsOf(b.rate);
  }
  return bps;
}

export function computeTax(taxableIncome: number, regime: Regime, startYear: number, tenantId: string = PLATFORM_DEFAULT_TENANT_ID) {
  const cfg = getTaxConfig(regime, startYear, tenantId);
  const slabs = cfg.slabs;
  const taxableIncomeMinor = BigInt(Math.round(taxableIncome)) * 100n;

  const { taxMinor: rawSlabMinor, breakdown } = slabTax(taxableIncomeMinor, slabs);
  const baseTaxMinor = roundRupeeMinor(rawSlabMinor);
  const rebateMinor = rebate87A(taxableIncomeMinor, baseTaxMinor, cfg, regime, startYear);
  const afterRebateMinor = maxBig(0n, baseTaxMinor - rebateMinor);
  let surchargeMinor = roundRupeeMinor(divRoundBig(afterRebateMinor * surchargeRateBps(taxableIncomeMinor, cfg.surchargeBands), 10000n));

  // Marginal relief at each surcharge threshold.
  for (const b of cfg.surchargeBands) {
    const thMinor = BigInt(b.above) * 100n;
    if (taxableIncomeMinor > thMinor) {
      const slabAtThMinor = roundRupeeMinor(slabTax(thMinor, slabs).taxMinor);
      const excessMinor = taxableIncomeMinor - thMinor;
      if (afterRebateMinor + surchargeMinor > slabAtThMinor + excessMinor) {
        surchargeMinor = maxBig(0n, slabAtThMinor + excessMinor - afterRebateMinor);
      }
    }
  }

  const cessMinor = roundRupeeMinor(divRoundBig((afterRebateMinor + surchargeMinor) * 400n, 10000n)); // 4% cess
  const totalMinor = roundTenRupeesMinor(afterRebateMinor + surchargeMinor + cessMinor);

  return {
    baseTax: toSafeInt(baseTaxMinor / 100n),
    rebate: toSafeInt(rebateMinor / 100n),
    surcharge: toSafeInt(surchargeMinor / 100n),
    cess: toSafeInt(cessMinor / 100n),
    totalTax: toSafeInt(totalMinor / 100n),
    slabBreakdown: breakdown,
  };
}

/**
 * Monthly TDS (in paise) for a payroll run: project annual taxable, compute
 * tax, spread /12. (payroll-calc audit note: already round-half-up via
 * roundRupeeMinor(divRoundBig(...)) below, NOT the truncating
 * `/100n/12n*100n` pattern monthlyTdsFromTaxableMinor and the pension-run TDS
 * bug had — nothing to fix here.)
 */
export function monthlyTdsMinor(annualGrossMinor: bigint, regime: Regime, startYear: number, tenantId: string = PLATFORM_DEFAULT_TENANT_ID): bigint {
  const stdDeductionMinor = BigInt(stdDeduction(regime, startYear, tenantId)) * 100n;
  const taxableMinor = roundTenRupeesMinor(maxBig(0n, annualGrossMinor - stdDeductionMinor));
  const taxable = toSafeInt(taxableMinor / 100n);
  const annualTaxMinor = BigInt(computeTax(taxable, regime, startYear, tenantId).totalTax) * 100n;
  const monthlyMinor = roundRupeeMinor(divRoundBig(annualTaxMinor, 12n));
  return monthlyMinor;
}

/** Sec 10(13A) HRA exemption (annual, paise) = least of: HRA received, rent - 10% salary, 50%/40% salary. */
export function hraExemptionMinor(salaryAnnualMinor: bigint, hraReceivedAnnualMinor: bigint, rentPaidAnnualMinor: bigint, isMetro: boolean): bigint {
  const a = hraReceivedAnnualMinor;
  const bRaw = rentPaidAnnualMinor - salaryAnnualMinor / 10n;
  const b = bRaw < 0n ? 0n : bRaw;
  const c = isMetro ? salaryAnnualMinor / 2n : (salaryAnnualMinor * 2n) / 5n;
  return [a, b, c].reduce((m, x) => (x < m ? x : m));
}

/** Full annual income tax (paise) from a precomputed ANNUAL TAXABLE income. */
export function annualTaxFromTaxableMinor(annualTaxableMinor: bigint, regime: Regime, startYear: number, tenantId: string = PLATFORM_DEFAULT_TENANT_ID): bigint {
  const taxableMinor = roundTenRupeesMinor(maxBig(0n, annualTaxableMinor)); // Sec 288A
  const taxableRupees = toSafeInt(taxableMinor / 100n);
  return BigInt(computeTax(taxableRupees, regime, startYear, tenantId).totalTax) * 100n;
}

/**
 * Monthly TDS (paise) from a precomputed ANNUAL TAXABLE income (flat /12).
 * LOW (payroll-calc audit) fix: was plain truncating bigint division
 * (`/100n/12n*100n`), the same under-withholding pattern as the pension-run
 * TDS bug (see consumer.ts's processPensionRun). Currently unreachable from
 * any production call site (only monthsRemaining-driven trueUpTdsMinor is —
 * see domain.ts computeSlip / consumer.ts processPensionRun) but is exported
 * and directly unit-tested, so it is fixed for whenever a future caller (e.g.
 * a tax preview/estimator with no run context) wires it up. Round-half-up via
 * monthlyTdsMinor's own pattern, not a flat truncate.
 */
export function monthlyTdsFromTaxableMinor(annualTaxableMinor: bigint, regime: Regime, startYear: number, tenantId: string = PLATFORM_DEFAULT_TENANT_ID): bigint {
  return roundRupeeMinor(divRoundBig(annualTaxFromTaxableMinor(annualTaxableMinor, regime, startYear, tenantId), 12n));
}

/**
 * Sec 192 monthly TDS with YTD true-up: spread the balance of the estimated
 * annual tax over the remaining months; the final month deducts the full residual.
 */
export function trueUpTdsMinor(annualTaxMinor: bigint, tdsDeductedYtdMinor: bigint, monthsRemaining: number): bigint {
  const balance = annualTaxMinor - tdsDeductedYtdMinor;
  if (balance <= 0n) return 0n;
  const m = monthsRemaining < 1 ? 1 : monthsRemaining;
  if (m === 1) return balance; // final month: full residual
  return roundRupeeMinor(divRoundBig(balance, BigInt(m)));
}

/**
 * Sec 192 annualisation (paise): salary actually paid so far in the FY + the
 * latest regular monthly gross projected over the months still to come. A
 * mid-year joiner has fewer paid months, so the projection is paid + remaining
 * (never a flat x12). No paid months and no remaining months => 0.
 */
export function projectAnnualGrossMinor(i: { paidGrossMinor: bigint; regularMonthlyGrossMinor: bigint; monthsRemaining: number }): bigint {
  const rem = BigInt(Math.max(0, Math.trunc(i.monthsRemaining)));
  const paid = i.paidGrossMinor > 0n ? i.paidGrossMinor : 0n;
  const reg = i.regularMonthlyGrossMinor > 0n ? i.regularMonthlyGrossMinor : 0n;
  return paid + reg * rem;
}

/**
 * Month-by-month TDS schedule (paise) for a flat annual liability: each month
 * deducts (annual tax - TDS so far) spread over the months left, the last
 * month deducting the exact residual, so the schedule sums to the liability.
 * Zero/negative liability => all zeros.
 */
export function tdsScheduleMinor(annualTaxMinor: bigint, months: number, tdsDeductedYtdMinor = 0n): bigint[] {
  const out: bigint[] = [];
  let deducted = tdsDeductedYtdMinor;
  const n = Math.max(0, Math.trunc(months));
  for (let k = 0; k < n; k++) {
    const t = trueUpTdsMinor(annualTaxMinor > 0n ? annualTaxMinor : 0n, deducted, n - k);
    out.push(t);
    deducted += t;
  }
  return out;
}

export function fyStartYearForMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return (m ?? 1) >= 4 ? (y ?? 0) : (y ?? 0) - 1; // Apr-Mar FY
}
