import { describe, it, expect } from "vitest";
import { calculateCtc, scaled4, type CtcConfigRow } from "../src/modules/ctc/calculator.js";
import { DEFAULT_STATUTORY_CONFIG } from "../src/modules/payroll/domain.js";

const cfg = DEFAULT_STATUTORY_CONFIG; // PF cap Rs 15,000/m, ESI cap Rs 21,000/m
const row = (code: string, calc: string, value: string, employer = false): CtcConfigRow =>
  ({ component_code: code, component_name: code, calc_type: calc, value, is_employer_cost: employer });
const ROWS = [row("BASIC", "pct_of_ctc", "50.0000"), row("HRA", "pct_of_basic", "40.0000"), row("SA", "pct_of_ctc", "10.0000"),
  row("ER_PF", "pct_of_basic", "12.0000", true), row("ER_ESI", "pct_of_basic", "3.2500", true)];

describe("UAT: /ctc/calculate respects the configured basic %, PF/ESI wage ceilings and integer math", () => {
  it("uses the configured BASIC (50%) instead of a hard-coded 40%", () => {
    const r = calculateCtc(120_000_000n, ROWS, cfg); // Rs 12,00,000 in paise
    expect(r.basicSource).toBe("config");
    expect(r.basicMinor).toBe(60_000_000n);
    expect(r.components.find((c) => c.code === "HRA")!.amountMinor).toBe(24_000_000n); // 40% of the configured basic
  });
  it("falls back to 40% only when no BASIC row is configured, and says so", () => {
    const r = calculateCtc(100_000_000n, ROWS.filter((x) => x.component_code !== "BASIC"), cfg);
    expect(r.basicSource).toBe("default_40_pct");
    expect(r.basicMinor).toBe(40_000_000n);
    expect(r.warnings.map((w) => w.code)).toContain("BASIC_NOT_CONFIGURED");
  });
  it("employer PF is on min(monthly basic, EPF ceiling): Rs 12L CTC, basic 50k/m -> 12% of 15,000 x 12", () => {
    const r = calculateCtc(120_000_000n, ROWS, cfg);
    expect(r.components.find((c) => c.code === "ER_PF")!.amountMinor).toBe(2_160_000n); // 12% of (15,000 x 12) = Rs 21,600
  });
  it("employer ESI is NOT charged once the monthly gross exceeds the ESI ceiling (Rs 12L CTC)", () => {
    const r = calculateCtc(120_000_000n, ROWS, cfg);
    expect(r.esiApplies).toBe(false);
    expect(r.components.find((c) => c.code === "ER_ESI")!.amountMinor).toBe(0n);
    expect(r.warnings.map((w) => w.code)).toContain("ESI_NOT_APPLICABLE");
  });
  it("employer ESI applies, on gross, for a low earner within the ceiling (Rs 3L CTC)", () => {
    const r = calculateCtc(30_000_000n, ROWS, cfg);
    expect(r.esiApplies).toBe(true);
    // gross = basic 50% + HRA 20% + SA 10% = 80% of 3,00,000 = 2,40,000; ESI 3.25% = 7,800
    expect(r.grossMinor).toBe(24_000_000n);
    expect(r.components.find((c) => c.code === "ER_ESI")!.amountMinor).toBe(780_000n);
  });
  it("keeps exact paise above 2^53 (no float rounding)", () => {
    const big = 9_007_199_254_740_993n; // 2^53 + 1
    const r = calculateCtc(big, [row("BASIC", "pct_of_ctc", "100.0000")], cfg);
    expect(r.basicMinor).toBe(big);
    expect(r.grossMinor).toBe(big);
  });
  it("parses NUMERIC strings exactly", () => {
    expect(scaled4("3.2500")).toBe(32_500n);
    expect(scaled4(40)).toBe(400_000n);
    expect(scaled4("12.00019")).toBe(120_001n);
  });
});
