/**
 * POST /v1/payroll/ctc/calculate -- the configured-component CTC breakdown. PURE, integer (bigint) minor-unit math only.
 *
 * UAT fixes over the previous inline route:
 *  - basic is the configured BASIC component (pct_of_ctc / fixed), not a hard-coded 40% (40% is only the documented
 *    fallback when the tenant has no BASIC row, and is reported as a warning);
 *  - employer PF is charged on min(monthly basic, EPF wage ceiling) x the configured rate, not on the whole basic;
 *  - employer ESI applies only while the MONTHLY gross is within the ESI wage ceiling (it was charged on a Rs 12L CTC), on gross;
 *  - amounts are bigint (a JSON number above 2^53 paise is refused up front instead of silently rounded).
 * Amounts are ANNUAL for the annual CTC passed in (as before). Percent values arrive as NUMERIC strings with up to 4 decimals.
 */
import type { StatutoryConfig } from "../payroll/domain.js";

export interface CtcConfigRow { component_code: string; component_name: string; calc_type: string; value: string | number; is_employer_cost: boolean }
export interface CtcComponentOut { code: string; name: string; amountMinor: bigint; isEmployerCost: boolean }
export interface CtcCalcResult {
  ctcMinor: bigint; grossMinor: bigint; employerCostMinor: bigint; basicMinor: bigint;
  basicSource: "config" | "default_40_pct"; esiApplies: boolean;
  components: CtcComponentOut[]; warnings: Array<{ code: string; message: string }>;
}

const PF_CODES = new Set(["ER_PF", "ER_EPF", "EMPLOYER_PF", "EPF_ER", "PF_ER"]);
const ESI_CODES = new Set(["ER_ESI", "EMPLOYER_ESI", "ESI_ER"]);
const SCALE = 10_000n; // 4 decimals

/** "40", "40.0000", 3.25 -> scaled by 10^4 (bigint). Throws on a non-numeric value. */
export function scaled4(v: string | number): bigint {
  const s = String(v).trim();
  const m = /^(-?\d+)(?:\.(\d{0,4})\d*)?$/.exec(s);
  if (!m) throw new RangeError(`not a decimal: ${s}`);
  const whole = BigInt(m[1]!);
  const frac = BigInt((m[2] ?? "").padEnd(4, "0") || "0");
  return whole < 0n || s.startsWith("-") ? whole * SCALE - frac : whole * SCALE + frac;
}

/** base x percent(value scaled 10^4) / 100, rounded half up, whole paise. */
const pctOf = (base: bigint, valueScaled: bigint): bigint => (base * valueScaled + (100n * SCALE) / 2n) / (100n * SCALE);

export function calculateCtc(ctcMinor: bigint, rows: CtcConfigRow[], cfg: StatutoryConfig): CtcCalcResult {
  const warnings: CtcCalcResult["warnings"] = [];
  const basicRow = rows.find((r) => r.component_code === "BASIC" && !r.is_employer_cost);
  let basic: bigint;
  let basicSource: CtcCalcResult["basicSource"] = "config";
  if (basicRow && basicRow.calc_type === "pct_of_ctc") basic = pctOf(ctcMinor, scaled4(basicRow.value));
  else if (basicRow && basicRow.calc_type === "fixed") basic = BigInt(Math.trunc(Number(basicRow.value)));
  else {
    basic = pctOf(ctcMinor, 40n * SCALE);
    basicSource = "default_40_pct";
    warnings.push({ code: "BASIC_NOT_CONFIGURED", message: "no BASIC component is configured as a percent of CTC; basic assumed 40% of CTC" });
  }

  // Non-employer components first (gross), so employer ESI can be tested against the monthly gross.
  const comps: CtcComponentOut[] = [];
  const amountOf = (r: CtcConfigRow): bigint => {
    if (r.component_code === "BASIC" && !r.is_employer_cost) return basic;
    if (r.calc_type === "pct_of_ctc") return pctOf(ctcMinor, scaled4(r.value));
    if (r.calc_type === "pct_of_basic") return pctOf(basic, scaled4(r.value));
    return BigInt(Math.trunc(Number(r.value))); // fixed (minor units) / formula (unsupported -> its literal value)
  };
  for (const r of rows.filter((x) => !x.is_employer_cost)) {
    comps.push({ code: r.component_code, name: r.component_name, amountMinor: amountOf(r), isEmployerCost: false });
  }
  const gross = comps.reduce((s, c) => s + c.amountMinor, 0n);
  const monthlyGross = gross / 12n;
  const monthlyBasic = basic / 12n;
  const esiApplies = monthlyGross <= cfg.esiWageCapMinor;

  let esiSkipped = false;
  for (const r of rows.filter((x) => x.is_employer_cost)) {
    let amount: bigint;
    if (PF_CODES.has(r.component_code)) {
      // EPF wage ceiling (monthly) applies to the annual basic.
      const wageAnnual = monthlyBasic > cfg.pfWageCapMinor ? cfg.pfWageCapMinor * 12n : basic;
      amount = pctOf(wageAnnual, scaled4(r.value));
    } else if (ESI_CODES.has(r.component_code)) {
      if (!esiApplies) { esiSkipped = true; amount = 0n; } else amount = pctOf(gross, scaled4(r.value));
    } else amount = amountOf(r);
    comps.push({ code: r.component_code, name: r.component_name, amountMinor: amount, isEmployerCost: true });
  }
  if (esiSkipped) warnings.push({ code: "ESI_NOT_APPLICABLE", message: "monthly gross is above the ESI wage ceiling, so no employer ESI is charged" });
  const employerCost = comps.filter((c) => c.isEmployerCost).reduce((s, c) => s + c.amountMinor, 0n);
  return { ctcMinor, grossMinor: gross, employerCostMinor: employerCost, basicMinor: basic, basicSource, esiApplies, components: comps, warnings };
}
