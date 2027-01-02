import { describe, it, expect } from "vitest";
import { elEncashment } from "./engine.js";
import { addYears, enhancedUntilDate, familyPensionOn, pensionPayableOn, revisePension, formatPpoNumber, superannuationDateOf, mulDivHalfUp, computeCaseBenefits } from "./case-engine.js";

describe("pension case engine (pure)", () => {
  it("superannuation date is the last day of the month the 60th birthday falls in", () => {
    expect(superannuationDateOf("1966-08-15")).toBe("2026-08-31");
    expect(superannuationDateOf("1966-08-01")).toBe("2026-07-31");
    expect(superannuationDateOf("1966-01-01")).toBe("2025-12-31");
  });
  it("adds years and rolls 29 Feb to 28 Feb", () => {
    expect(addYears("2024-02-29", 15)).toBe("2039-02-28");
    expect(addYears("2026-08-31", 15)).toBe("2041-08-31");
  });
  it("family pension is enhanced until the earlier of seven years and the deceased's 67th birthday", () => {
    expect(enhancedUntilDate("2026-12-15", "1970-05-05")).toBe("2033-12-15");
    expect(enhancedUntilDate("2026-12-15", "1962-05-05")).toBe("2029-05-05"); // age 67 first
    expect(enhancedUntilDate("2026-12-15", null)).toBe("2033-12-15");
    const i = { deathDate: "2026-12-15", deceasedDob: "1970-05-05", lastBasicMinor: 7_800_000n };
    expect(familyPensionOn(i, "2033-12-15")).toMatchObject({ phase: "enhanced", monthlyMinor: 3_900_000n });
    expect(familyPensionOn(i, "2033-12-16")).toMatchObject({ phase: "normal", monthlyMinor: 2_340_000n });
  });
  it("restores the commuted pension on the restoration date, and never reduces when nothing was commuted", () => {
    const b = { monthlyPensionMinor: 100n, residualPensionMinor: 60n, commutedValueMinor: 5n, commutationRestoreOn: "2041-08-31" };
    expect(pensionPayableOn(b, "2041-08-30")).toMatchObject({ phase: "reduced", monthlyMinor: 60n });
    expect(pensionPayableOn(b, "2041-08-31")).toMatchObject({ phase: "restored", monthlyMinor: 100n });
    expect(pensionPayableOn({ ...b, commutedValueMinor: 0n }, "2030-01-01")).toMatchObject({ phase: "restored", monthlyMinor: 100n });
  });
  it("revises by a fitment factor in exact integer arithmetic, half-up", () => {
    expect(revisePension(6_900_000n, 25700)).toBe(17_733_000n);
    expect(revisePension(1n, 25000)).toBe(3n); // 2.5 -> 3 (half-up)
    expect(() => revisePension(1n, 0)).toThrow();
    expect(mulDivHalfUp(10n, 1n, 3n)).toBe(3n);
  });
  it("formats PPO numbers", () => { expect(formatPpoNumber(2027, 42)).toBe("PPO/2027/000042"); });
  it("NPS employees carry no defined-benefit pension", () => {
    const b = computeCaseBenefits({ retirementType: "superannuation", pensionScheme: "NPS", dateOfJoining: "2008-01-01", retirementDate: "2030-01-31", lastBasicMinor: 5_000_000n, daRatePct: 50, dateOfBirth: "1970-01-05" });
    expect(b.eligible).toBe(false);
    expect(b.monthlyPensionMinor).toBe(0n);
  });
  it("EL encashment is exact integer paise (no float drift), capped by the policy ceiling", () => {
    // basic Rs 1,23,456.78, DA 53.25%, 240 days: the exact half-up result, computed independently in bigint
    expect(elEncashment(12_345_678n, 53.25, 240)).toBe((12_345_678n * 15_325n * 24_000n * 2n + 10_000n * 30n * 100n) / (10_000n * 30n * 100n * 2n));
    expect(elEncashment(9_200_000n, 50, 240)).toBe(110_400_000n);
    expect(elEncashment(9_200_000n, 50, 400, 250)).toBe(9_200_000n * 3n / 2n * 250n / 30n);
    expect(elEncashment(1n, 0, 15)).toBe(1n); // 15/30 = 0.5 paise rounds half-up to 1
    expect(elEncashment(9_200_000n, 50, 0)).toBe(0n);
    expect(elEncashment(9_200_000n, 50, 10.5)).toBe(4_830_000n);
  });
});
