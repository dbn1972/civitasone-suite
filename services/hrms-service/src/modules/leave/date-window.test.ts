import { describe, it, expect, afterEach } from "vitest";
import { envDays, leaveDateWindow, leaveDateWindowRefusal, LEAVE_LOOKBACK_DAYS, LEAVE_LOOKAHEAD_DAYS } from "./date-window.js";

describe("leave date window", () => {
  const today = "2026-06-15";
  it("computes the window from the named constants", () => {
    const w = leaveDateWindow(today);
    expect(w.min).toBe("2025-06-15");
    expect(w.max).toBe("2027-06-15");
    expect(LEAVE_LOOKBACK_DAYS).toBe(365);
    expect(LEAVE_LOOKAHEAD_DAYS).toBe(365);
  });
  it("accepts dates inside the window", () => {
    expect(leaveDateWindowRefusal("2026-06-20", "2026-06-22", today)).toBeNull();
    expect(leaveDateWindowRefusal("2025-06-15", "2027-06-15", today)).toBeNull();
  });
  it("refuses far-past and far-future dates", () => {
    expect(leaveDateWindowRefusal("1990-01-01", "1990-01-02", today)).toMatch(/outside the allowed window/);
    expect(leaveDateWindowRefusal("2099-01-05", "2099-01-06", today)).toMatch(/outside the allowed window/);
    expect(leaveDateWindowRefusal("2025-06-14", "2025-06-20", today)).not.toBeNull();
  });
});

describe("envDays (LEAVE_LOOKBACK_DAYS / LEAVE_LOOKAHEAD_DAYS parsing)", () => {
  const VAR = "LEAVE_TEST_DAYS_PARSE";
  afterEach(() => { delete process.env[VAR]; });

  it("falls back to the default when unset", () => {
    expect(envDays(VAR, 365)).toBe(365);
  });
  it("falls back to the default (not a 0-day window) for an empty or blank string", () => {
    process.env[VAR] = "";
    expect(envDays(VAR, 365)).toBe(365);
    process.env[VAR] = "   ";
    expect(envDays(VAR, 365)).toBe(365);
  });
  it("falls back for zero, negative, fractional and non-numeric values", () => {
    for (const v of ["0", "-5", "1.5", "abc", "NaN", "Infinity"]) {
      process.env[VAR] = v;
      expect(envDays(VAR, 365)).toBe(365);
    }
  });
  it("honours a valid positive integer override", () => {
    process.env[VAR] = "30";
    expect(envDays(VAR, 365)).toBe(30);
  });
});
