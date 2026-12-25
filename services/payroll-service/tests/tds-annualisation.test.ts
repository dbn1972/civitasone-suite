/** Sec 192 annualised TDS: projection + month-by-month schedule with final-month true-up. */
import { describe, it, expect } from "vitest";
import {
  annualTaxFromTaxableMinor, projectAnnualGrossMinor, tdsScheduleMinor, stdDeduction,
} from "../src/modules/tax/engine.js";

const FY = 2026;
const sum = (a: bigint[]) => a.reduce((s, x) => s + x, 0n);
const liability = (annualGrossMinor: bigint) =>
  annualTaxFromTaxableMinor(annualGrossMinor - BigInt(stdDeduction("new", FY)) * 100n, "new", FY);

describe("annualised TDS", () => {
  const monthly = 20_000_000n; // Rs 2,00,000 / month

  it("flat salary: 12 monthly TDS sum to the annual liability", () => {
    const annual = projectAnnualGrossMinor({ paidGrossMinor: 0n, regularMonthlyGrossMinor: monthly, monthsRemaining: 12 });
    expect(annual).toBe(monthly * 12n);
    const tax = liability(annual);
    expect(tax).toBeGreaterThan(0n);
    const sched = tdsScheduleMinor(tax, 12);
    expect(sched).toHaveLength(12);
    expect(sum(sched)).toBe(tax);
    expect(sched.every((t) => t > 0n)).toBe(true);
  });

  it("mid-year joiner (joins Oct => 6 months) annualises over paid + remaining only", () => {
    // 6 months remaining, nothing paid yet: projection is 6 x monthly, not 12 x.
    const annual = projectAnnualGrossMinor({ paidGrossMinor: 0n, regularMonthlyGrossMinor: monthly, monthsRemaining: 6 });
    expect(annual).toBe(monthly * 6n);
    const tax = liability(annual);
    const sched = tdsScheduleMinor(tax, 6);
    expect(sched).toHaveLength(6);
    expect(sum(sched)).toBe(tax);
    expect(tax).toBeLessThan(liability(monthly * 12n));
  });

  it("catch-up: a raise mid-year re-spreads the balance over remaining months", () => {
    // 3 months paid at 2L (TDS so far from the 12-month plan), then salary doubles for 9 months.
    const paid = monthly * 3n;
    const annual = projectAnnualGrossMinor({ paidGrossMinor: paid, regularMonthlyGrossMinor: monthly * 2n, monthsRemaining: 9 });
    const tax = liability(annual);
    const ytd = sum(tdsScheduleMinor(liability(monthly * 12n), 12).slice(0, 3));
    const rest = tdsScheduleMinor(tax, 9, ytd);
    expect(ytd + sum(rest)).toBe(tax);
  });

  it("zero / negative taxable income => TDS 0, never negative", () => {
    const tax = liability(0n);
    expect(tax).toBe(0n);
    expect(tdsScheduleMinor(tax, 12).every((t) => t === 0n)).toBe(true);
    expect(tdsScheduleMinor(-5n, 3)).toEqual([0n, 0n, 0n]);
    expect(projectAnnualGrossMinor({ paidGrossMinor: 0n, regularMonthlyGrossMinor: -1n, monthsRemaining: 5 })).toBe(0n);
  });

  it("over-deducted YTD => 0 (excess is not clawed back)", () => {
    const tax = liability(monthly * 12n);
    expect(tdsScheduleMinor(tax, 3, tax + 100n)).toEqual([0n, 0n, 0n]);
  });

  it("final month is the exact residual to the annual liability", () => {
    const tax = liability(monthly * 12n);
    const first11 = tdsScheduleMinor(tax, 12).slice(0, 11);
    const ytd = sum(first11);
    expect(tdsScheduleMinor(tax, 1, ytd)).toEqual([tax - ytd]);
  });
});
