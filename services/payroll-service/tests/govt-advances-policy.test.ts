/** Pure policy for government advances: eligibility, recovery schedule, foreclosure quote, maker-checker. No DB. */
import { describe, it, expect } from "vitest";
import { addMonths, buildSchedule, checkAdvanceEligibility, currentPeriodIst, decideSanction, foreclosureQuote, maxEligibleMinor, monthlyInterestMinor } from "../src/modules/advances/policy.js";
import { DEFAULT_ADVANCE_TYPES } from "../src/modules/advances/type-rules.js";

const hba = DEFAULT_ADVANCE_TYPES.hba;
const festival = DEFAULT_ADVANCE_TYPES.festival;
const base = { activeSameType: 0, existingMonthlyMinor: 0n, grossMinor: null, principalInstalments: 12 };

describe("addMonths / currentPeriodIst", () => {
  it("rolls over the year both ways", () => {
    expect(addMonths("2026-11", 3)).toBe("2027-02");
    expect(addMonths("2026-01", 0)).toBe("2026-01");
    expect(addMonths("2026-03", -4)).toBe("2025-11");
    expect(() => addMonths("2026-13", 1)).toThrow();
  });
  it("reads the Asia/Kolkata month (a UTC evening is already next month in IST)", () => {
    expect(currentPeriodIst(new Date("2026-08-31T20:00:00Z"))).toBe("2026-09");
    expect(currentPeriodIst(new Date("2026-08-31T10:00:00Z"))).toBe("2026-08");
  });
});

describe("eligibility", () => {
  it("HBA limit is the LOWER of the rupee ceiling and 34 x basic pay", () => {
    expect(maxEligibleMinor(hba, 6_000_000n)).toBe(204_000_000n); // 34 x Rs 60,000 = Rs 20.4 lakh < Rs 25 lakh
    expect(maxEligibleMinor(hba, 9_000_000n)).toBe(250_000_000n); // 34 x Rs 90,000 = 30.6 lakh -> capped at 25 lakh
    expect(maxEligibleMinor(festival, null)).toBe(1_000_000n);
  });
  it("accepts an in-limit request and refuses each breach with its own code", () => {
    expect(checkAdvanceEligibility({ ...base, rule: hba, requestedMinor: 20_000_000n, basicPayMinor: 6_000_000n }).eligible).toBe(true);
    const codes = (over: Partial<Parameters<typeof checkAdvanceEligibility>[0]>) =>
      checkAdvanceEligibility({ ...base, rule: hba, requestedMinor: 20_000_000n, basicPayMinor: 6_000_000n, ...over }).issues.map((i) => i.code);
    expect(codes({ requestedMinor: 300_000_000n })).toContain("EXCEEDS_SANCTION_LIMIT");
    expect(codes({ principalInstalments: 181 })).toContain("TOO_MANY_INSTALMENTS");
    expect(codes({ activeSameType: 1 })).toContain("ACTIVE_ADVANCE_EXISTS");
    expect(codes({ basicPayMinor: null })).toContain("BASIC_PAY_UNAVAILABLE");
    expect(codes({ existingMonthlyMinor: 4_000_000n, grossMinor: 10_000_000n })).toContain("COMBINED_RECOVERY_CAP_EXCEEDED");
    expect(codes({ rule: { ...hba, active: false } as never })).toContain("TYPE_INACTIVE");
  });
});

describe("recovery schedule (principal first, then interest)", () => {
  it("interest-free: equal principal instalments, the last absorbs the remainder, no interest rows", () => {
    const rows = buildSchedule({ principalMinor: 1_000_003n, rateBps: 0, principalInstalments: 10, interestInstalments: 0, firstPeriod: "2026-09" });
    expect(rows).toHaveLength(10);
    expect(rows.every((r) => r.kind === "principal" && r.interestAccruedMinor === 0n)).toBe(true);
    expect(rows.reduce((s, r) => s + r.amountMinor, 0n)).toBe(1_000_003n);
    expect(rows[0]!.amountMinor).toBe(100_000n);
    expect(rows[9]!.amountMinor).toBe(100_003n);
    expect(rows[0]!.duePeriod).toBe("2026-09");
    expect(rows[9]!.duePeriod).toBe("2027-06");
  });
  it("interest-bearing: interest accrues on the REDUCING balance and is recovered after the principal", () => {
    // Rs 1,00,000 at 7.10% over 4 instalments: opening balances 100000, 75000, 50000, 25000 (rupees).
    const rows = buildSchedule({ principalMinor: 10_000_000n, rateBps: 710, principalInstalments: 4, interestInstalments: 2, firstPeriod: "2026-10" });
    const principal = rows.filter((r) => r.kind === "principal");
    const interest = rows.filter((r) => r.kind === "interest");
    expect(principal.map((r) => r.amountMinor)).toEqual([2_500_000n, 2_500_000n, 2_500_000n, 2_500_000n]);
    expect(principal.map((r) => r.interestAccruedMinor)).toEqual([
      monthlyInterestMinor(10_000_000n, 710), monthlyInterestMinor(7_500_000n, 710), monthlyInterestMinor(5_000_000n, 710), monthlyInterestMinor(2_500_000n, 710),
    ]);
    expect(monthlyInterestMinor(10_000_000n, 710)).toBe(59_167n); // 10,000,000 x 710 / 120,000 = 59,166.67 -> half-up
    const totalAccrued = principal.reduce((s, r) => s + r.interestAccruedMinor, 0n);
    expect(interest).toHaveLength(2);
    expect(interest.reduce((s, r) => s + r.amountMinor, 0n)).toBe(totalAccrued);
    expect(interest[0]!.duePeriod).toBe("2027-02"); // the month after the last principal instalment (2027-01)
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("never produces a zero-paise row and refuses a principal smaller than its instalment count", () => {
    const rows = buildSchedule({ principalMinor: 100_000n, rateBps: 710, principalInstalments: 2, interestInstalments: 60, firstPeriod: "2026-09" });
    expect(rows.every((r) => r.amountMinor > 0n)).toBe(true);
    expect(() => buildSchedule({ principalMinor: 3n, rateBps: 0, principalInstalments: 4, interestInstalments: 0, firstPeriod: "2026-09" })).toThrow();
  });
});

describe("foreclosure quote", () => {
  it("principal outstanding + accrued-unpaid interest + the month in progress", () => {
    const q = foreclosureQuote({ principalOutstandingMinor: 7_500_000n, interestAccruedMinor: 59_167n, interestRecoveredMinor: 0n, rateBps: 710 });
    expect(q.principalMinor).toBe(7_500_000n);
    expect(q.interestMinor).toBe(59_167n + monthlyInterestMinor(7_500_000n, 710));
    expect(q.totalMinor).toBe(q.principalMinor + q.interestMinor);
    expect(foreclosureQuote({ principalOutstandingMinor: 500_000n, interestAccruedMinor: 0n, interestRecoveredMinor: 0n, rateBps: 0 }).interestMinor).toBe(0n);
  });
});

describe("maker-checker on sanction", () => {
  const adv = { status: "applied", appliedBy: "officer-a", employeeId: "emp-1" };
  it("the filer and the beneficiary employee cannot sanction; a different officer can", () => {
    expect(decideSanction(adv, "officer-a", null)).toMatchObject({ allowed: false, code: "SELF_SANCTION_FORBIDDEN", status: 403 });
    expect(decideSanction(adv, "officer-b", "emp-1")).toMatchObject({ allowed: false, code: "SELF_SANCTION_FORBIDDEN" });
    expect(decideSanction(adv, "officer-b", "emp-9")).toEqual({ allowed: true });
    expect(decideSanction(adv, "officer-b", null)).toEqual({ allowed: true });
  });
  it("only an applied advance can be sanctioned", () => {
    expect(decideSanction({ ...adv, status: "sanctioned" }, "officer-b", null)).toMatchObject({ allowed: false, code: "ADVANCE_NOT_SANCTIONABLE", status: 409 });
  });
});
