import { describe, it, expect } from "vitest";
import { createPlanBody, planYearWindow } from "./validators.js";

const base = { unitId: "11111111-1111-4111-8111-111111111111", cadre: "Section Officer" };

describe("createPlanBody planYear window", () => {
  it("window is [now-1, now+5]", () => {
    expect(planYearWindow(2026)).toEqual({ min: 2025, max: 2031 });
  });
  it("accepts the current year and the window edges", () => {
    const { min, max } = planYearWindow();
    for (const planYear of [min, new Date().getFullYear(), max]) {
      expect(createPlanBody.safeParse({ ...base, planYear }).success).toBe(true);
    }
  });
  it("rejects 1900 and years beyond the window", () => {
    const { min, max } = planYearWindow();
    for (const planYear of [1900, min - 1, max + 1, 2999]) {
      expect(createPlanBody.safeParse({ ...base, planYear }).success).toBe(false);
    }
  });
});
