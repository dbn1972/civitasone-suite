/** Pure claim entitlement by 7th-CPC pay level: LTC, medical, CEA, TA/DA. No DB. */
import { describe, it, expect } from "vitest";
import { computeEntitlement, decideClaimSanction, inclusiveDays, ltcBlockYear, type PriorUsage } from "../src/modules/claims/entitlement.js";
import { DEFAULT_ENTITLEMENT_RULES, effectiveRules, findRule } from "../src/modules/claims/entitlement-rules.js";

const none: PriorUsage = { ltcHometownInBlock: 0, ltcAllIndiaInBlock: 0, ceaOtherChildrenInYear: 0, ceaThisChildInYear: 0 };
const rules = effectiveRules([]);

describe("rules", () => {
  it("every default rule resolves for every pay level 1-18", () => {
    const codes = new Set(DEFAULT_ENTITLEMENT_RULES.map((r) => r.ruleCode));
    for (const code of codes) for (let lvl = 1; lvl <= 18; lvl++) {
      expect(findRule(rules, code as never, lvl), `${code} level ${lvl}`).not.toBeNull();
    }
  });
  it("a tenant override REPLACES the default rows of that code only", () => {
    const eff = effectiveRules([{ ruleCode: "CEA_PER_CHILD_ANNUAL", payLevelFrom: 1, payLevelTo: 18, value: 3_000_000n, textValue: null }]);
    expect(findRule(eff, "CEA_PER_CHILD_ANNUAL", 10)!.value).toBe(3_000_000n);
    expect(findRule(eff, "CEA_MAX_CHILDREN", 10)!.value).toBe(2n);
    expect(eff.filter((r) => r.ruleCode === "CEA_PER_CHILD_ANNUAL")).toHaveLength(1);
  });
});

describe("LTC", () => {
  it("block years are 4-year windows: 2022-25, 2026-29", () => {
    expect(ltcBlockYear("2022-01-01")).toBe("2022-25");
    expect(ltcBlockYear("2025-12-31")).toBe("2022-25");
    expect(ltcBlockYear("2026-11-10")).toBe("2026-29");
  });
  const ltc = (over: object) => ({ journeyType: "hometown" as const, journeyDate: "2026-11-10", travellers: 3, actualFareMinor: 4_000_000, ...over });
  it("entitlement = lesser of actual fare and the per-person class cap x travellers, by pay level", () => {
    const l10 = computeEntitlement("ltc", 10, ltc({}), rules, none); // level 10: home-town cap Rs 11,000/person
    expect(l10.entitlementMinor).toBe(3_300_000n);
    expect(l10.claimedMinor).toBe(4_000_000n);
    expect(l10.blockYear).toBe("2026-29");
    expect(l10.entitledClass).toBe("AC 2-tier");
    const l3 = computeEntitlement("ltc", 3, ltc({}), rules, none); // level 3: Rs 4,500/person
    expect(l3.entitlementMinor).toBe(1_350_000n);
    const cheap = computeEntitlement("ltc", 10, ltc({ actualFareMinor: 2_000_000 }), rules, none);
    expect(cheap.entitlementMinor).toBe(2_000_000n); // actuals below the cap are paid as claimed
    const allIndia = computeEntitlement("ltc", 10, ltc({ journeyType: "all_india", travellers: 2, actualFareMinor: 6_000_000 }), rules, none);
    expect(allIndia.entitlementMinor).toBe(4_800_000n); // 2 x Rs 24,000
  });
  it("refuses a claim beyond the block limit or the family size", () => {
    expect(computeEntitlement("ltc", 10, ltc({}), rules, { ...none, ltcHometownInBlock: 2 }).issues.map((i) => i.code)).toContain("LTC_BLOCK_LIMIT_REACHED");
    expect(computeEntitlement("ltc", 10, ltc({ journeyType: "all_india" }), rules, { ...none, ltcAllIndiaInBlock: 1 }).issues.map((i) => i.code)).toContain("LTC_BLOCK_LIMIT_REACHED");
    expect(computeEntitlement("ltc", 10, ltc({ travellers: 6 }), rules, none).issues.map((i) => i.code)).toContain("TOO_MANY_TRAVELLERS");
    expect(computeEntitlement("ltc", 10, ltc({}), rules, { ...none, ltcHometownInBlock: 1 }).issues).toEqual([]);
  });
});

describe("medical / CEA / TA-DA", () => {
  it("medical pays verified actuals, and reports the ward entitlement of the pay level", () => {
    const r = computeEntitlement("medical", 4, { patientRelation: "spouse", treatmentFrom: "2026-05-01", treatmentTo: "2026-05-06", hospital: "Lok Nayak Hospital, Delhi", billedMinor: 8_550_000 }, rules, none);
    expect(r.entitlementMinor).toBe(8_550_000n);
    expect(r.entitledClass).toBe("General ward");
    const capped = computeEntitlement("medical", 4, { patientRelation: "self", treatmentFrom: "2026-05-01", treatmentTo: "2026-05-02", hospital: "AIIMS, New Delhi", billedMinor: 5_000_000 },
      effectiveRules([{ ruleCode: "MEDICAL_PER_CLAIM_CAP", payLevelFrom: 1, payLevelTo: 18, value: 3_000_000n, textValue: null }]), none);
    expect(capped.entitlementMinor).toBe(3_000_000n);
  });
  it("CEA caps tuition at Rs 27,000 per child per year, hostel at Rs 81,000, at most two children, no duplicates", () => {
    const d = { childRef: "Ananya Sharma", academicYear: "2026-27", tuitionFeesMinor: 3_200_000, hostelExpenseMinor: 0 };
    expect(computeEntitlement("cea", 10, d, rules, none).entitlementMinor).toBe(2_700_000n);
    expect(computeEntitlement("cea", 10, { ...d, tuitionFeesMinor: 1_800_000 }, rules, none).entitlementMinor).toBe(1_800_000n);
    const hostel = computeEntitlement("cea", 10, { ...d, hostelExpenseMinor: 9_500_000 }, rules, none);
    expect(hostel.entitlementMinor).toBe(2_700_000n + 8_100_000n);
    expect(hostel.claimedMinor).toBe(3_200_000n + 9_500_000n);
    expect(computeEntitlement("cea", 10, d, rules, { ...none, ceaOtherChildrenInYear: 2 }).issues.map((i) => i.code)).toContain("CEA_MAX_CHILDREN_REACHED");
    expect(computeEntitlement("cea", 10, d, rules, { ...none, ceaThisChildInYear: 1 }).issues.map((i) => i.code)).toContain("CEA_DUPLICATE");
  });
  it("TA/DA = capped daily allowance + fare at actuals + lodging capped per night, by pay level", () => {
    expect(inclusiveDays("2026-09-01", "2026-09-04")).toBe(4);
    const d = { tourFrom: "2026-09-01", tourTo: "2026-09-04", purpose: "Inspection of district treasury, Bhopal", nights: 3, fareMinor: 420_000, lodgingMinor: 1_500_000, dailyAllowanceClaimedMinor: 400_000 };
    const r = computeEntitlement("tada", 10, d, rules, none); // level 10: DA Rs 900/day, lodging Rs 3,500/night
    expect(r.entitlementMinor).toBe(360_000n + 420_000n + 1_050_000n); // DA 4 x 900, fare 4,200, lodging 3 x 3,500
    expect(r.lines).toHaveLength(3);
    expect(computeEntitlement("tada", 10, { ...d, tourTo: "2026-08-30" }, rules, none).issues.map((i) => i.code)).toContain("TOUR_DATES_INVALID");
  });
});

describe("maker-checker on claim sanction", () => {
  const claim = { status: "verified", submittedBy: "officer-a", employeeId: "emp-1" };
  it("the submitter and the claimant cannot sanction; verification must come first", () => {
    expect(decideClaimSanction(claim, "officer-a", null)).toMatchObject({ allowed: false, code: "SELF_SANCTION_FORBIDDEN" });
    expect(decideClaimSanction(claim, "officer-b", "emp-1")).toMatchObject({ allowed: false, code: "SELF_SANCTION_FORBIDDEN" });
    expect(decideClaimSanction(claim, "officer-b", null)).toEqual({ allowed: true });
    expect(decideClaimSanction({ ...claim, status: "submitted" }, "officer-b", null)).toMatchObject({ allowed: false, code: "CLAIM_NOT_VERIFIED", status: 409 });
  });
});
