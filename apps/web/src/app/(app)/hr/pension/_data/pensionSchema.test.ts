import { describe, expect, it } from "vitest";
import { EMPTY_CASE, factorToBps, validateCase, validateFamily, validateRevision } from "./pensionSchema";

const EMP = "11111111-1111-4111-8111-111111111111";

describe("factorToBps", () => {
  it("converts a decimal fitment factor to integer basis points without float maths", () => {
    expect(factorToBps("2.57")).toBe(25700);
    expect(factorToBps("1")).toBe(10000);
    expect(factorToBps("5.00")).toBe(50000);
    expect(factorToBps("1.2345")).toBe(12345);
  });
  it("rejects out-of-range and malformed input", () => {
    expect(factorToBps("0.99")).toBeNull();
    expect(factorToBps("5.01")).toBeNull();
    expect(factorToBps("abc")).toBeNull();
    expect(factorToBps("")).toBeNull();
  });
});

describe("validateCase", () => {
  const ok = { ...EMPTY_CASE, employeeId: EMP, retirementDate: "2027-03-31" };
  it("accepts the defaults (DA 50, commutation 40) and converts rupees to integer paise", () => {
    const r = validateCase({ ...ok, avgEmolumentsRupees: "52,000".replace(",", ""), ageNextBirthday: "61" });
    expect(r).toMatchObject({ ok: true, data: { employeeId: EMP, daRatePct: 50, commutePct: 40, avgEmolumentsMinor: 5200000, ageNextBirthday: 61 } });
  });
  it("caps commutation at 40 and validates the optional fields", () => {
    expect(validateCase({ ...ok, commutePct: "41" })).toMatchObject({ ok: false, errors: { commutePct: expect.any(String) } });
    expect(validateCase({ ...ok, ageNextBirthday: "30" })).toMatchObject({ ok: false, errors: { ageNextBirthday: expect.any(String) } });
    expect(validateCase({ ...ok, avgEmolumentsRupees: "12.345" })).toMatchObject({ ok: false, errors: { avgEmolumentsRupees: expect.any(String) } });
    expect(validateCase({ ...ok, employeeId: "" })).toMatchObject({ ok: false, errors: { employeeId: expect.any(String) } });
  });
});

describe("validateRevision", () => {
  const ok = { eventCode: "8th_cpc", effectiveFrom: "2028-01-01", factor: "2.57", reason: "Eighth pay commission fitment" };
  it("normalises the event code and emits basis points", () => {
    expect(validateRevision(ok, "2027-03-31")).toMatchObject({ ok: true, data: { eventCode: "8TH_CPC", fitmentFactorBps: 25700 } });
  });
  it("rejects a date before retirement, a bad factor and a short reason", () => {
    expect(validateRevision({ ...ok, effectiveFrom: "2027-01-01" }, "2027-03-31")).toMatchObject({ ok: false, errors: { effectiveFrom: expect.stringMatching(/before the retirement/i) } });
    expect(validateRevision({ ...ok, factor: "7" }, "2027-03-31")).toMatchObject({ ok: false, errors: { factor: expect.any(String) } });
    expect(validateRevision({ ...ok, reason: "short" }, "2027-03-31")).toMatchObject({ ok: false, errors: { reason: expect.any(String) } });
  });
});

describe("validateFamily", () => {
  const ok = { employeeId: EMP, beneficiaryName: "Meena Rao", relationship: "spouse" as const, deathDate: "2026-01-10" };
  it("accepts a valid award and rejects a future death date", () => {
    expect(validateFamily(ok, "2026-06-01").ok).toBe(true);
    expect(validateFamily({ ...ok, deathDate: "2026-07-01" }, "2026-06-01")).toMatchObject({ ok: false, errors: { deathDate: expect.stringMatching(/future/i) } });
    expect(validateFamily({ ...ok, beneficiaryName: "M" }, "2026-06-01")).toMatchObject({ ok: false, errors: { beneficiaryName: expect.any(String) } });
  });
});
