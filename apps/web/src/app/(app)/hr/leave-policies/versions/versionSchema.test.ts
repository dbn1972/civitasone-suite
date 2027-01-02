import { describe, expect, it } from "vitest";
import { EMPTY_PROPOSE, validatePropose, type ProposeFormValues } from "./versionSchema";

const ctx = { latestEffectiveFrom: "2026-01-01", today: "2026-06-01" };
const valid: ProposeFormValues = {
  ...EMPTY_PROPOSE,
  leaveTypeCode: "el",
  effectiveFrom: "2026-07-01",
  accrualFrequency: "half_yearly",
  accrualPerPeriod: "15",
  accrualPerCompletedMonth: "2.5",
  maxDaysPerYear: "30",
  maxAccumulation: "300",
  carryForward: true,
  carryForwardCap: "300",
  encashmentRule: "on_retirement",
  encashmentMaxDays: "300",
  maxContinuousDays: "180",
  reason: "Aligned with the revised service rules",
};

describe("validatePropose (mirror of proposeVersionBody + route pre-checks)", () => {
  it("accepts a valid version and upper-cases the code", () => {
    const r = validatePropose(valid, ctx);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.leaveTypeCode).toBe("EL");
      expect(r.data.carryForwardCap).toBe(300);
      expect(r.data.halfPayConversionRatio).toBeNull();
    }
  });
  it("rejects an effective date in the past or not after the latest version", () => {
    expect(validatePropose({ ...valid, effectiveFrom: "2026-05-01" }, ctx)).toMatchObject({ ok: false, errors: { effectiveFrom: expect.stringMatching(/past/i) } });
    expect(validatePropose({ ...valid, effectiveFrom: "2026-06-01" }, { latestEffectiveFrom: "2026-06-01", today: "2026-01-01" })).toMatchObject({
      ok: false,
      errors: { effectiveFrom: expect.stringMatching(/after the latest/i) },
    });
  });
  it("applies the cross-field rules", () => {
    expect(validatePropose({ ...valid, encashmentRule: "none", encashmentMaxDays: "5" }, ctx)).toMatchObject({ ok: false, errors: { encashmentMaxDays: expect.stringMatching(/0 when/i) } });
    expect(validatePropose({ ...valid, carryForward: false }, ctx)).toMatchObject({ ok: false, errors: { carryForwardCap: expect.stringMatching(/needs carry-forward/i) } });
    expect(validatePropose({ ...valid, carryForwardCap: "400", maxAccumulation: "300" }, ctx)).toMatchObject({ ok: false, errors: { carryForwardCap: expect.stringMatching(/exceed/i) } });
  });
  it("requires a reason of 10 characters and a numeric range", () => {
    expect(validatePropose({ ...valid, reason: "short" }, ctx)).toMatchObject({ ok: false, errors: { reason: expect.any(String) } });
    expect(validatePropose({ ...valid, maxDaysPerYear: "12.5" }, ctx)).toMatchObject({ ok: false, errors: { maxDaysPerYear: expect.any(String) } });
    expect(validatePropose({ ...valid, maxContinuousDays: "0" }, ctx)).toMatchObject({ ok: false, errors: { maxContinuousDays: expect.any(String) } });
  });
});
