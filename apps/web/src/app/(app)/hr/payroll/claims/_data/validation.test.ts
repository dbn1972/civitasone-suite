import { describe, it, expect } from "vitest";
import { buildClaimBody, emptyClaimForm, validateBands, validateClaimSanction, type BandDraft } from "./validation";

const EMP = "11111111-1111-4111-8111-111111111111";

describe("buildClaimBody", () => {
  it("needs an employee and the LTC details", () => {
    const r = buildClaimBody(emptyClaimForm(null));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.employeeId).toMatch(/Choose the employee/);
      expect(r.errors.journeyDate).toBeDefined();
      expect(r.errors.actualFareMinor).toBeDefined();
    }
  });

  it("builds an LTC body with integer paise and no empty destination", () => {
    const f = emptyClaimForm(EMP);
    f.ltc = { journeyType: "all_india", journeyDate: "2026-11-02", travellers: "3", actualFare: "12500.75", destination: "" };
    const r = buildClaimBody(f);
    expect(r).toEqual({ ok: true, body: { employeeId: EMP, claimType: "ltc", details: { journeyType: "all_india", journeyDate: "2026-11-02", travellers: 3, actualFareMinor: 1250075 } } });
  });

  it("rejects more than 10 travellers and a fare with 3 decimals", () => {
    const f = emptyClaimForm(EMP);
    f.ltc = { journeyType: "hometown", journeyDate: "2026-11-02", travellers: "11", actualFare: "100.123", destination: "" };
    const r = buildClaimBody(f);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.travellers).toMatch(/At most 10/);
      expect(r.errors.actualFareMinor).toMatch(/rupees/);
    }
  });

  it("checks CEA academic years are consecutive and that something is claimed", () => {
    const f = emptyClaimForm(EMP);
    f.claimType = "cea";
    f.cea = { childRef: "Aarav", academicYear: "2025-27", tuitionFees: "", hostelExpense: "" };
    const bad = buildClaimBody(f);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.academicYear).toMatch(/consecutive/);
      expect(bad.errors.tuitionFeesMinor).toMatch(/at least one/);
    }
    f.cea = { childRef: "Aarav", academicYear: "2025-26", tuitionFees: "18000", hostelExpense: "" };
    expect(buildClaimBody(f)).toEqual({ ok: true, body: { employeeId: EMP, claimType: "cea", details: { childRef: "Aarav", academicYear: "2025-26", tuitionFeesMinor: 1800000, hostelExpenseMinor: 0 } } });
  });

  it("requires TA/DA dates in order and at least one amount", () => {
    const f = emptyClaimForm(EMP);
    f.claimType = "tada";
    f.tada = { tourFrom: "2026-12-10", tourTo: "2026-12-08", purpose: "Audit visit", nights: "2", fare: "", lodging: "", dailyAllowance: "" };
    const r = buildClaimBody(f);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.tourTo).toMatch(/can't end before/);
      expect(r.errors.fareMinor).toMatch(/at least one amount/);
    }
  });

  it("builds a medical body", () => {
    const f = emptyClaimForm(EMP);
    f.claimType = "medical";
    f.medical = { patientRelation: "parent", treatmentFrom: "2026-10-01", treatmentTo: "2026-10-05", hospital: "Civil Hospital", billed: "42000" };
    const r = buildClaimBody(f);
    expect(r.ok && r.body.claimType === "medical" && (r.body.details as { billedMinor: number }).billedMinor).toBe(4200000);
  });
});

describe("validateClaimSanction", () => {
  it("caps the approved amount at the entitlement and needs remarks", () => {
    expect(validateClaimSanction({ approvedRupees: "1000", remarks: "" }, 50_000)).toEqual({ ok: false, errors: { approvedMinor: expect.stringMatching(/can't be more than the entitlement/), remarks: expect.any(String) } });
    expect(validateClaimSanction({ approvedRupees: "", remarks: "Verified bills" }, 50_000)).toEqual({ ok: true, body: { remarks: "Verified bills" } });
    expect(validateClaimSanction({ approvedRupees: "400", remarks: "ok" }, 50_000)).toEqual({ ok: true, body: { approvedMinor: 40000, remarks: "ok" } });
  });
});

describe("validateBands", () => {
  const all: BandDraft[] = [{ from: "1", to: "18", value: "4500", text: "" }];
  it("accepts one band covering 1-18", () => {
    expect(validateBands(all, "money")).toEqual({ ok: true, rows: [{ payLevelFrom: 1, payLevelTo: 18, value: 450000, textValue: null }] });
  });
  it("reports missing levels and overlaps", () => {
    const gap = validateBands([{ from: "1", to: "5", value: "1", text: "" }, { from: "8", to: "18", value: "2", text: "" }], "count");
    expect(gap.ok).toBe(false);
    if (!gap.ok) expect(gap.errors.join(" ")).toMatch(/Missing: 6, 7/);
    const overlap = validateBands([{ from: "1", to: "10", value: "1", text: "" }, { from: "10", to: "18", value: "2", text: "" }], "count");
    expect(overlap.ok).toBe(false);
    if (!overlap.ok) expect(overlap.errors.join(" ")).toMatch(/overlap/);
  });
  it("requires text for text rules and a number for count rules", () => {
    expect(validateBands([{ from: "1", to: "18", value: "", text: "" }], "text").ok).toBe(false);
    expect(validateBands([{ from: "1", to: "18", value: "2.5", text: "" }], "count").ok).toBe(false);
    expect(validateBands([{ from: "1", to: "18", value: "", text: "AC 3-tier" }], "text")).toEqual({ ok: true, rows: [{ payLevelFrom: 1, payLevelTo: 18, value: null, textValue: "AC 3-tier" }] });
  });
});
