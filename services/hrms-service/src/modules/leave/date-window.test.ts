import { describe, it, expect } from "vitest";
import { leaveDateWindow, leaveDateWindowRefusal, LEAVE_LOOKBACK_DAYS, LEAVE_LOOKAHEAD_DAYS } from "./date-window.js";

describe("leave date window", () => {
  const today = "2026-06-15";
  it("computes the window from the named constants", () => {
    const w = leaveDateWindow(today);
    expect(w.min).toBe("2026-03-17");
    expect(w.max).toBe("2027-06-15");
    expect(LEAVE_LOOKBACK_DAYS).toBe(90);
    expect(LEAVE_LOOKAHEAD_DAYS).toBe(365);
  });
  it("accepts dates inside the window", () => {
    expect(leaveDateWindowRefusal("2026-06-20", "2026-06-22", today)).toBeNull();
    expect(leaveDateWindowRefusal("2026-03-17", "2027-06-15", today)).toBeNull();
  });
  it("refuses far-past and far-future dates", () => {
    expect(leaveDateWindowRefusal("1990-01-01", "1990-01-02", today)).toMatch(/outside the allowed window/);
    expect(leaveDateWindowRefusal("2099-01-05", "2099-01-06", today)).toMatch(/outside the allowed window/);
    expect(leaveDateWindowRefusal("2026-03-16", "2026-03-20", today)).not.toBeNull();
  });
});
