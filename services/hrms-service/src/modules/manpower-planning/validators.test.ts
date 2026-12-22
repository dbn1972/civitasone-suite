import { describe, it, expect } from "vitest";
import { createPlanBody, MIN_PLAN_YEAR, MAX_PLAN_YEAR_AHEAD, maxPlanYear } from "./validators.js";

/**
 * GAP-HR-STAFFING-PLAN-06 (HRM manual UAT): /hr/staffing-plan listed plan
 * years 1900 and 2031 because the create validator allowed [1900, 3000].
 * A plan year must be a near-term, sane year.
 */
const base = {
  unitId: "11111111-1111-1111-1111-111111111111",
  cadre: "Upper Division Clerk",
  requiredStrength: 5,
  sanctionedStrength: 5,
  filledStrength: 3,
};

describe("manpower plan validators — planYear range (GAP-HR-STAFFING-PLAN-06)", () => {
  const thisYear = new Date().getUTCFullYear();

  it("accepts the current year, the system-era floor and the top of the forward window", () => {
    expect(createPlanBody.safeParse({ ...base, planYear: thisYear }).success).toBe(true);
    expect(createPlanBody.safeParse({ ...base, planYear: MIN_PLAN_YEAR }).success).toBe(true);
    expect(createPlanBody.safeParse({ ...base, planYear: maxPlanYear() }).success).toBe(true);
  });

  it("rejects an absurd past year (the 1900 seen in the manual)", () => {
    expect(createPlanBody.safeParse({ ...base, planYear: 1900 }).success).toBe(false);
    expect(createPlanBody.safeParse({ ...base, planYear: MIN_PLAN_YEAR - 1 }).success).toBe(false);
  });

  it("rejects a year past the forward-planning window (the 2031 seen in the manual)", () => {
    // 2031 is well beyond thisYear + MAX_PLAN_YEAR_AHEAD for any plausible run date.
    expect(createPlanBody.safeParse({ ...base, planYear: thisYear + MAX_PLAN_YEAR_AHEAD + 1 }).success).toBe(false);
    expect(createPlanBody.safeParse({ ...base, planYear: maxPlanYear() + 1 }).success).toBe(false);
    expect(createPlanBody.safeParse({ ...base, planYear: 2031 }).success).toBe(
      2031 <= thisYear + MAX_PLAN_YEAR_AHEAD,
    );
  });

  it("still enforces the integer constraint", () => {
    expect(createPlanBody.safeParse({ ...base, planYear: thisYear + 0.5 }).success).toBe(false);
  });
});
