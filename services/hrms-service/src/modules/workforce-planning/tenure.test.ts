import { describe, it, expect } from "vitest";
import { normalizeAvgTenureYears } from "./tenure.js";

/**
 * GAP-HR-WORKFORCE-ANALYTICS-09 (HRM manual UAT): /hr/workforce/analytics
 * showed an average tenure of -2.4 years because some employees carry a
 * future date_of_joining. The calc must never surface a negative tenure.
 */
describe("normalizeAvgTenureYears (GAP-HR-WORKFORCE-ANALYTICS-09)", () => {
  it("clamps a negative average (future join dates) to 0", () => {
    expect(normalizeAvgTenureYears(-2.4)).toBe(0);
    expect(normalizeAvgTenureYears("-2.4")).toBe(0);
    expect(normalizeAvgTenureYears(-0.0001)).toBe(0);
  });

  it("passes a normal positive tenure through unchanged (string or number from the driver)", () => {
    expect(normalizeAvgTenureYears(7.3)).toBeCloseTo(7.3);
    expect(normalizeAvgTenureYears("7.3")).toBeCloseTo(7.3);
  });

  it("keeps 0 as 0", () => {
    expect(normalizeAvgTenureYears(0)).toBe(0);
    expect(normalizeAvgTenureYears("0")).toBe(0);
  });

  it("returns null for unknown (null/undefined), never 0", () => {
    expect(normalizeAvgTenureYears(null)).toBeNull();
    expect(normalizeAvgTenureYears(undefined)).toBeNull();
  });

  it("returns null for a non-finite value rather than NaN", () => {
    expect(normalizeAvgTenureYears("not-a-number")).toBeNull();
    expect(normalizeAvgTenureYears(Number.NaN)).toBeNull();
    expect(normalizeAvgTenureYears(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
