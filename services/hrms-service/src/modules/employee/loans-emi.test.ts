/**
 * HRMS loans — reducing-balance EMI (UAT defect D1: EMI ignored interest).
 * Pure unit test, no DB.
 */
import { describe, it, expect } from "vitest";
import { computeEmiMinor, buildLoanSchedule } from "./loans-emi.js";

function formula(p: number, bps: number, n: number): number {
  const r = bps / 12 / 10000;
  return (p * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
}

describe("computeEmiMinor", () => {
  it("non-zero rate matches P*r*(1+r)^n/((1+r)^n-1), rounded to the paisa (UAT case: Rs12,00,000 @7% x120)", () => {
    const emi = computeEmiMinor(120_000_000, 700, 120);
    expect(emi).toBe(Math.round(formula(120_000_000, 700, 120)));
    expect(emi).toBeGreaterThan(1_000_000); // was exactly P/n = 1,000,000 (interest ignored)
    expect(emi).toBe(1_393_302); // Rs13,933.02
  });

  it("zero rate falls back to P/n with no divide-by-zero", () => {
    expect(computeEmiMinor(120_000_000, 0, 120)).toBe(1_000_000);
    expect(Number.isFinite(computeEmiMinor(1_000_000, 0, 7))).toBe(true);
    expect(computeEmiMinor(1_000_000, 0, 7)).toBe(Math.round(1_000_000 / 7));
  });

  it("rejects invalid inputs", () => {
    expect(() => computeEmiMinor(0, 700, 12)).toThrow(RangeError);
    expect(() => computeEmiMinor(1000, -1, 12)).toThrow(RangeError);
    expect(() => computeEmiMinor(1000, 700, 0)).toThrow(RangeError);
    // non-finite result (pow overflow) throws RangeError, never NaN
    expect(() => computeEmiMinor(1_000_000, 100_000_000, 360)).toThrow(RangeError);
    expect(() => computeEmiMinor(1_000_000, Infinity, 12)).toThrow(RangeError);
    expect(Number.isFinite(computeEmiMinor(120_000_000, 10000, 360))).toBe(true);
  });
});

describe("buildLoanSchedule", () => {
  it("instalments sum to principal + schedule interest and close at exactly 0 (final instalment takes the remainder)", () => {
    const s = buildLoanSchedule(120_000_000, 700, 120);
    expect(s.instalments).toHaveLength(120);
    const sumEmi = s.instalments.reduce((a, i) => a + i.emiMinor, 0);
    const sumPrincipal = s.instalments.reduce((a, i) => a + i.principalMinor, 0);
    const sumInterest = s.instalments.reduce((a, i) => a + i.interestMinor, 0);
    expect(sumPrincipal).toBe(120_000_000);
    expect(sumEmi).toBe(120_000_000 + sumInterest);
    expect(sumEmi).toBe(s.totalPayableMinor);
    expect(s.instalments[119]!.closingMinor).toBe(0);
    // interest is real: total payable materially exceeds principal
    expect(s.totalInterestMinor).toBeGreaterThan(0);
    // all but the last instalment equal the EMI; last differs by at most a few paise
    expect(s.instalments[0]!.emiMinor).toBe(s.emiMinor);
    expect(Math.abs(s.instalments[119]!.emiMinor - s.emiMinor)).toBeLessThan(200);
  });

  it("zero rate: P/n each, remainder lands on the last instalment, total == principal", () => {
    const s = buildLoanSchedule(1_000_000, 0, 7);
    expect(s.totalInterestMinor).toBe(0);
    expect(s.totalPayableMinor).toBe(1_000_000);
    expect(s.instalments.reduce((a, i) => a + i.emiMinor, 0)).toBe(1_000_000);
    expect(s.instalments[6]!.closingMinor).toBe(0);
  });
});
