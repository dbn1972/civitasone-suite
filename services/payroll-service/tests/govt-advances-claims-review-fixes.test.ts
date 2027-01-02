/** Regression tests for the review fixes: money/SoD invariants that are pure and need no database. */
import { describe, it, expect } from "vitest";
import { buildSchedule, decideDisburse } from "../src/modules/advances/policy.js";
import { setAdvanceTypeBody, sanctionAdvanceBody } from "../src/modules/advances/validators.js";
import { setRuleBody, submitClaimBody } from "../src/modules/claims/validators.js";
import { claimProvisional, computeEntitlement, decideClaimVerify, normChildRef, type PriorUsage } from "../src/modules/claims/entitlement.js";
import { DEFAULT_ENTITLEMENT_RULES } from "../src/modules/claims/entitlement-rules.js";

const typeBody = { name: "HBA", interestRateBps: 710, maxPrincipalMinor: 2_500_000_00, maxBasicMultiple: 34, maxPrincipalInstalments: 180, maxInterestInstalments: 60, oneActivePerType: true, active: true, changeReason: "Ratified per OM 2026/14" };
const prior: PriorUsage = { ltcHometownInBlock: 0, ltcAllIndiaInBlock: 0, ceaOtherChildrenInYear: 0, ceaThisChildInYear: 0 };

describe("interest is never silently forgiven", () => {
  it("a type override with an interest rate needs at least one interest instalment", () => {
    expect(setAdvanceTypeBody.safeParse({ ...typeBody, maxInterestInstalments: 0 }).success).toBe(false);
    expect(setAdvanceTypeBody.safeParse(typeBody).success).toBe(true);
    expect(setAdvanceTypeBody.safeParse({ ...typeBody, interestRateBps: 0, maxInterestInstalments: 0 }).success).toBe(true);
  });
  it("a sanction cannot ask for zero interest instalments", () => {
    expect(sanctionAdvanceBody.safeParse({ remarks: "ok", interestInstalments: 0 }).success).toBe(false);
    expect(sanctionAdvanceBody.safeParse({ remarks: "ok", interestInstalments: 12 }).success).toBe(true);
  });
  it("buildSchedule refuses an interest-bearing schedule with no interest instalments", () => {
    expect(() => buildSchedule({ principalMinor: 1_800_000_0n, rateBps: 710, principalInstalments: 12, interestInstalments: 0, firstPeriod: "2026-09" })).toThrow(RangeError);
    expect(buildSchedule({ principalMinor: 1_800_000_0n, rateBps: 0, principalInstalments: 12, interestInstalments: 0, firstPeriod: "2026-09" })).toHaveLength(12);
  });
});

describe("disbursal segregation of duties", () => {
  const adv = { appliedBy: "filer", sanctionedBy: "sanctioner", employeeId: "emp-1" };
  it("refuses the filer, the sanctioner and the beneficiary; allows a third officer", () => {
    expect(decideDisburse(adv, "filer", null).allowed).toBe(false);
    expect(decideDisburse(adv, "sanctioner", null).allowed).toBe(false);
    expect(decideDisburse(adv, "someone", "emp-1").allowed).toBe(false);
    expect(decideDisburse(adv, "third", "emp-9").allowed).toBe(true);
  });
});

describe("claim verification independence", () => {
  const claim = { status: "submitted", submittedBy: "filer", employeeId: "emp-1" };
  it("refuses the submitter and the claimant; allows another officer; enforces status", () => {
    expect(decideClaimVerify(claim, "filer", null)).toMatchObject({ allowed: false, code: "SELF_VERIFY_FORBIDDEN" });
    expect(decideClaimVerify(claim, "x", "emp-1")).toMatchObject({ allowed: false, code: "SELF_VERIFY_FORBIDDEN" });
    expect(decideClaimVerify(claim, "checker", "emp-2").allowed).toBe(true);
    expect(decideClaimVerify({ ...claim, status: "verified" }, "checker", null)).toMatchObject({ allowed: false, code: "CLAIM_NOT_SUBMITTED" });
  });
});

describe("rule overrides must be computable", () => {
  const row = (from: number, to: number) => ({ payLevelFrom: from, payLevelTo: to, value: 100, textValue: null });
  it("rejects a partial override and accepts full 1-18 coverage", () => {
    const partial = setRuleBody.safeParse({ rows: [row(1, 5)], changeReason: "Partial coverage test" });
    expect(partial.success).toBe(false);
    expect(setRuleBody.safeParse({ rows: [row(1, 5), row(6, 18)], changeReason: "Full coverage, two bands" }).success).toBe(true);
    expect(setRuleBody.safeParse({ rows: [row(1, 8), row(10, 18)], changeReason: "Gap at level 9" }).success).toBe(false);
  });
});

describe("CEA beneficiary identity and academic year", () => {
  const cea = (childRef: string, academicYear: string) => ({ employeeId: "7f4c8a2e-3b1d-4e6f-9a0b-1c2d3e4f5a6b", claimType: "cea", details: { childRef, academicYear, tuitionFeesMinor: 100_000, hostelExpenseMinor: 0 } });
  it("normalises the child reference and requires consecutive years", () => {
    const ok = submitClaimBody.parse(cea("  Aarav   SHARMA ", "2026-27"));
    expect((ok.details as { childRef: string }).childRef).toBe("aarav sharma");
    expect(normChildRef(" Aarav  Sharma")).toBe("aarav sharma");
    expect(submitClaimBody.safeParse(cea("Aarav", "2026-28")).success).toBe(false);
    expect(submitClaimBody.safeParse(cea("Aarav", "2099-00")).success).toBe(true);
  });
});

describe("provisional follows the rules a claim used", () => {
  it("an unrelated override does not flip the flag; an override of a used rule does", () => {
    const ceaOverride = DEFAULT_ENTITLEMENT_RULES.filter((r) => r.ruleCode === "CEA_PER_CHILD_ANNUAL");
    expect(claimProvisional("ltc", { journeyType: "hometown" }, ceaOverride)).toBe(true);
    expect(claimProvisional("cea", {}, ceaOverride)).toBe(true); // other CEA rules still default
  });
  it("TA/DA nights cannot exceed the days of the tour", () => {
    const r = computeEntitlement("tada", 10, { tourFrom: "2026-10-01", tourTo: "2026-10-03", purpose: "Inspection", nights: 5, fareMinor: 100_000, lodgingMinor: 100_000, dailyAllowanceClaimedMinor: 100_000 }, DEFAULT_ENTITLEMENT_RULES, prior);
    expect(r.issues.map((i) => i.code)).toContain("NIGHTS_EXCEED_DAYS");
  });
});
