import { describe, it, expect } from "vitest";
import { offCycleTdsMinor } from "../src/modules/payroll/domain.js";

const T = "00000000-0000-0000-0000-000000000000";
describe("UAT: off-cycle TDS is the marginal s.192 tax, not a flat 30%", () => {
  it("a Rs 20,00,000 bonus is NOT taxed at 30% (Rs 6,00,000)", () => {
    const tds = offCycleTdsMinor({
      amountMinor: 200_000_000n, regime: "new", fyStartYear: 2026, tenantId: T,
      paidGrossMinor: 0n, paidMonths: 0, monthsRemaining: 0,
    });
    // slab tax on Rs 20L (new regime) is far below the flat 30% of Rs 6,00,000
    expect(tds > 0n).toBe(true);
    expect(tds < 60_000_000n).toBe(true);
  });
  it("a low earner paid a small bonus owes nothing; a high earner pays the top marginal rate", () => {
    const low = offCycleTdsMinor({ amountMinor: 1_000_000n, regime: "new", fyStartYear: 2026, tenantId: T, paidGrossMinor: 8_000_000n, paidMonths: 2, monthsRemaining: 10 });
    expect(low).toBe(0n);
    const high = offCycleTdsMinor({ amountMinor: 1_000_000n, regime: "new", fyStartYear: 2026, tenantId: T, paidGrossMinor: 200_000_000n, paidMonths: 2, monthsRemaining: 10 });
    expect(high >= 300_000n && high <= 400_000n).toBe(true); // top slab + surcharge + 4% cess
  });
  it("is whole rupees and never exceeds the payment", () => {
    const t = offCycleTdsMinor({ amountMinor: 12_345_67n, regime: "old", fyStartYear: 2026, tenantId: T, paidGrossMinor: 90_000_000n, paidMonths: 3, monthsRemaining: 9 });
    expect(t % 100n).toBe(0n);
    expect(t <= 12_345_67n).toBe(true);
    expect(offCycleTdsMinor({ amountMinor: 0n, regime: "new", fyStartYear: 2026, tenantId: T, paidGrossMinor: 0n, paidMonths: 0, monthsRemaining: 0 })).toBe(0n);
  });
});
