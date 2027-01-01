/**
 * court-fee pure domain (no DB, no clock). ALL MONEY = BigInt paise: explicit integer-arithmetic and
 * no-float-drift assertions (0.1 + 0.2 style traps, 1% of an odd paise claim, huge values beyond 2^53).
 */
import { describe, it, expect } from "vitest";
import {
  parsePaise, ceilDiv, adValoremMinor, formatRupees, bigintsToStrings, pickSchedule, computeFee, windowsOverlap, sameScope,
  assertScheduleShape, deriveStatus, netOf, collectedOf, outstandingOf, applyReduction, assertPayable, assertRefundable,
  assertDeciderNotRequester, assertAdjustmentTransition, fiscalYearOf, formatReceiptNo, reconcile, isEffective, MAX_PAISE,
  deriveScheduleId, deriveAssessmentId, derivePaymentId, type FeeScheduleLike, type Money,
} from "../src/modules/court-fee/domain.js";

const T = "aaaaaaaa-1111-4000-8000-000000000001";
const COURT = "bbbbbbbb-1111-4000-8000-000000000001";

const sched = (o: Partial<FeeScheduleLike> = {}): FeeScheduleLike => ({
  id: "s1", feeType: "filing", caseType: null, courtId: null, action: null, label: "Filing fee", calcMethod: "flat",
  baseMinor: 10000n, unitMinor: 0n, rateBps: 0, minMinor: 0n, maxMinor: null, effectiveFrom: "2026-04-01", effectiveTo: null, active: true, ...o,
});
const money = (o: Partial<Money> = {}): Money => ({ grossMinor: 10000n, exemptionMinor: 0n, waiverMinor: 0n, paidMinor: 0n, refundedMinor: 0n, ...o });

describe("parsePaise — integer paise only", () => {
  it("accepts digit strings, safe integers and bigint", () => {
    expect(parsePaise("10000")).toBe(10000n);
    expect(parsePaise(500)).toBe(500n);
    expect(parsePaise(7n)).toBe(7n);
    expect(parsePaise("9223372036854775807")).toBe(MAX_PAISE);
  });
  it("rejects floats, negatives, decimals, exponents, unsafe ints and > BIGINT max", () => {
    for (const bad of [0.5, 100.25, -1, "-1", "1.5", "1e3", "", "abc", NaN, Infinity, 2 ** 53, "9223372036854775808", null, undefined]) {
      expect(() => parsePaise(bad), String(bad)).toThrow(/FEE_INVALID/);
    }
  });
});

describe("no float drift (BigInt paise arithmetic is exact)", () => {
  it("the classic 0.1 + 0.2 trap does not exist in paise", () => {
    expect(0.1 + 0.2).not.toBe(0.3);                       // float world is broken…
    expect(10n + 20n).toBe(30n);                            // …paise world is exact
    expect(parsePaise("10") + parsePaise("20")).toBe(30n);
  });
  it("sums of 1 paisa x 1,000,000 are exactly 1,000,000 (no accumulation error)", () => {
    let t = 0n; for (let i = 0; i < 1_000_000; i++) t += 1n;
    expect(t).toBe(1_000_000n);
  });
  it("amounts beyond Number.MAX_SAFE_INTEGER keep every digit", () => {
    const big = 9_007_199_254_740_993n; // 2^53 + 1 — a float would round this to ...992
    expect(Number(big)).toBe(Number(big - 1n)); // the float collapses two distinct paise values…
    expect((big + 1n).toString()).toBe("9007199254740994"); // …BigInt does not
    expect(parsePaise("9007199254740993")).toBe(big);
    expect(bigintsToStrings({ a: big })).toEqual({ a: "9007199254740993" });
  });
  it("ad valorem rounds UP in exact integer math: 1% of ₹333.33 (33333p) = 334p, never 333.33", () => {
    expect(adValoremMinor(33333n, 100)).toBe(334n);
    expect(ceilDiv(33300n, 100n)).toBe(333n);  // exact division: no rounding added
    expect(ceilDiv(33301n, 100n)).toBe(334n);
    expect(adValoremMinor(0n, 100)).toBe(0n);
    expect(adValoremMinor(10_000_000_00n, 50)).toBe(5_000_000n); // 0.5% of ₹1 crore = ₹50,000
    expect(typeof adValoremMinor(33333n, 100)).toBe("bigint");
  });
  it("huge claim values multiply without precision loss", () => {
    const claim = 9_000_000_000_000_000n; // > 2^53
    expect(adValoremMinor(claim, 100)).toBe(90_000_000_000_000n);
  });
  it("split payments sum exactly to the net", () => {
    const m = money({ grossMinor: 33334n });
    const parts = [11111n, 11111n, 11112n];
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(netOf(m));
  });
});

describe("computeFee", () => {
  it("flat filing fee ₹100 = 10000 paise", () => {
    const b = computeFee(sched(), {});
    expect(b.totalMinor).toBe(10000n);
    expect(b.lines).toEqual([{ code: "base", label: "Filing fee", amountMinor: 10000n }]);
    expect(b.adjustedBy).toBeNull();
  });
  it("certified copy ₹5/page × 12 pages = 6000 paise", () => {
    const b = computeFee(sched({ feeType: "copy", calcMethod: "per_unit", baseMinor: 0n, unitMinor: 500n, label: "Certified copy per page" }), { quantity: 12 });
    expect(b.totalMinor).toBe(6000n);
    expect(b.lines).toHaveLength(1);
  });
  it("per_unit with a fixed component adds both lines", () => {
    const b = computeFee(sched({ calcMethod: "per_unit", baseMinor: 2500n, unitMinor: 500n }), { quantity: 4 });
    expect(b.totalMinor).toBe(4500n);
    expect(b.lines.map((l) => l.code)).toEqual(["base", "per_unit"]);
  });
  it("ad valorem 1% of ₹2,50,000 = ₹2,500, min/max clamps apply", () => {
    const s = sched({ calcMethod: "ad_valorem", baseMinor: 0n, rateBps: 100, minMinor: 10000n, maxMinor: 30_000_000n });
    expect(computeFee(s, { claimValueMinor: 25_000_000n }).totalMinor).toBe(250_000n);
    const low = computeFee(s, { claimValueMinor: 100_000n }); // 1% = 1000p < min 10000p
    expect(low.totalMinor).toBe(10000n); expect(low.adjustedBy).toBe("min");
    const high = computeFee(s, { claimValueMinor: 90_000_000_000n }); // 1% = 9e8 > max 3e7
    expect(high.totalMinor).toBe(30_000_000n); expect(high.adjustedBy).toBe("max");
  });
  it("ad valorem needs a claim value; bad quantity is rejected", () => {
    expect(() => computeFee(sched({ calcMethod: "ad_valorem", rateBps: 100 }), {})).toThrow(/claimValueMinor is required/);
    expect(() => computeFee(sched(), { quantity: 0 })).toThrow(/quantity/);
    expect(() => computeFee(sched({ calcMethod: "bogus" }), {})).toThrow(/unknown calc method/);
  });
});

describe("overflow guard — a total beyond BIGINT is refused, never stored", () => {
  it("base + ad valorem that exceeds 2^63-1 throws FEE_INVALID", () => {
    const s = sched({ calcMethod: "ad_valorem", baseMinor: 1n, rateBps: 10000 });
    expect(computeFee(s, { claimValueMinor: MAX_PAISE - 1n }).totalMinor).toBe(MAX_PAISE);
    expect(() => computeFee(s, { claimValueMinor: MAX_PAISE })).toThrow(/FEE_INVALID.*maximum/);
  });
  it("unitMinor x quantity and multi-line sums overflow are refused", () => {
    expect(() => computeFee(sched({ calcMethod: "per_unit", baseMinor: 0n, unitMinor: MAX_PAISE }), { quantity: 2 })).toThrow(/FEE_INVALID/);
    expect(() => computeFee(sched({ calcMethod: "per_unit", baseMinor: MAX_PAISE, unitMinor: 1n }), { quantity: 1 })).toThrow(/FEE_INVALID/);
  });
  it("cumulative payments beyond BIGINT are refused", () => {
    expect(() => assertPayable(money({ grossMinor: MAX_PAISE, paidMinor: MAX_PAISE - 5n }), 10n)).toThrow(/FEE_INVALID/);
  });
});

describe("pickSchedule — config-driven, effective-dated, most-specific wins", () => {
  const generic = sched({ id: "g", baseMinor: 10000n });
  const civil = sched({ id: "c", caseType: "civil", baseMinor: 15000n });
  const civilCourt = sched({ id: "cc", caseType: "civil", courtId: COURT, baseMinor: 20000n });
  const ctx = { feeType: "filing", caseType: "civil", courtId: COURT, action: null, asOf: "2027-01-02" };

  it("court+case_type beats case_type beats wildcard", () => {
    expect(pickSchedule([generic, civil, civilCourt], ctx)?.id).toBe("cc");
    expect(pickSchedule([generic, civil, civilCourt], { ...ctx, courtId: null })?.id).toBe("c");
    expect(pickSchedule([generic, civil, civilCourt], { ...ctx, caseType: "revenue_appeal", courtId: null })?.id).toBe("g");
  });
  it("respects the fee type, the active flag and the effective window", () => {
    expect(pickSchedule([generic], { ...ctx, feeType: "appeal" })).toBeNull();
    expect(pickSchedule([sched({ active: false })], ctx)).toBeNull();
    expect(pickSchedule([sched({ effectiveFrom: "2027-04-01" })], ctx)).toBeNull();
    expect(pickSchedule([sched({ effectiveTo: "2026-12-31" })], ctx)).toBeNull();
    expect(isEffective(sched({ effectiveTo: "2027-01-02" }), "2027-01-02")).toBe(true);
  });
  it("a revised rate takes over from its effective date (latest effective_from wins on overlap)", () => {
    const old = sched({ id: "old", baseMinor: 10000n, effectiveFrom: "2026-04-01", effectiveTo: "2026-12-31" });
    const rev = sched({ id: "new", baseMinor: 12000n, effectiveFrom: "2027-01-01" });
    expect(pickSchedule([old, rev], { ...ctx, caseType: null, courtId: null, asOf: "2026-06-01" })?.id).toBe("old");
    expect(pickSchedule([old, rev], { ...ctx, caseType: null, courtId: null, asOf: "2027-01-02" })?.id).toBe("new");
  });
});

describe("schedule validation helpers", () => {
  it("windowsOverlap is inclusive and treats a null end as open", () => {
    expect(windowsOverlap("2026-04-01", "2026-12-31", "2027-01-01", null)).toBe(false);
    expect(windowsOverlap("2026-04-01", "2027-01-01", "2027-01-01", null)).toBe(true);
    expect(windowsOverlap("2026-04-01", null, "2030-01-01", null)).toBe(true);
  });
  it("sameScope is NULL-aware", () => {
    expect(sameScope(sched(), sched())).toBe(true);
    expect(sameScope(sched(), sched({ caseType: "civil" }))).toBe(false);
  });
  it("assertScheduleShape rejects inconsistent rates", () => {
    const ok = { calcMethod: "flat", baseMinor: 1n, unitMinor: 0n, rateBps: 0, minMinor: 0n, maxMinor: null, effectiveFrom: "2027-01-01", effectiveTo: null };
    expect(() => assertScheduleShape(ok)).not.toThrow();
    expect(() => assertScheduleShape({ ...ok, effectiveTo: "2026-01-01" })).toThrow(/effectiveTo/);
    expect(() => assertScheduleShape({ ...ok, effectiveFrom: "2027-02-30" })).toThrow(/real YYYY-MM-DD/);
    expect(() => assertScheduleShape({ ...ok, minMinor: 10n, maxMinor: 5n })).toThrow(/maxMinor/);
    expect(() => assertScheduleShape({ ...ok, calcMethod: "per_unit" })).toThrow(/unitMinor > 0/);
    expect(() => assertScheduleShape({ ...ok, calcMethod: "ad_valorem" })).toThrow(/rateBps > 0/);
  });
});

describe("assessment status + exemption / waiver / refund arithmetic", () => {
  it("lifecycle: assessed → partially_paid → paid", () => {
    expect(deriveStatus(money())).toBe("assessed");
    expect(deriveStatus(money({ paidMinor: 4000n }))).toBe("partially_paid");
    expect(deriveStatus(money({ paidMinor: 10000n }))).toBe("paid");
  });
  it("full exemption / waiver → net 0 → exempted / waived", () => {
    const e = applyReduction(money(), "exemption", null);
    expect(e.appliedMinor).toBe(10000n); expect(netOf(e.money)).toBe(0n); expect(deriveStatus(e.money)).toBe("exempted");
    const w = applyReduction(money(), "waiver", null);
    expect(deriveStatus(w.money)).toBe("waived");
  });
  it("partial waiver reduces the net exactly", () => {
    const w = applyReduction(money({ grossMinor: 33334n }), "waiver", 11111n);
    expect(netOf(w.money)).toBe(22223n);
    expect(outstandingOf(w.money)).toBe(22223n);
  });
  it("cannot reduce below what is already collected (refund instead)", () => {
    expect(() => applyReduction(money({ paidMinor: 6000n }), "waiver", 5000n)).toThrow(/FEE_ADJUSTMENT_EXCEEDS/);
    expect(applyReduction(money({ paidMinor: 6000n }), "waiver", 4000n).money.waiverMinor).toBe(4000n);
    expect(() => applyReduction(money({ paidMinor: 10000n }), "exemption", null)).toThrow(/nothing outstanding/);
  });
  it("refund accounting: collected = paid − refunded; full refund → refunded", () => {
    const m = money({ paidMinor: 10000n, refundedMinor: 10000n });
    expect(collectedOf(m)).toBe(0n);
    expect(deriveStatus(m)).toBe("refunded");
    expect(deriveStatus(money({ paidMinor: 10000n, refundedMinor: 2500n }))).toBe("partially_paid");
  });
  it("assertPayable blocks overpayment / nothing due / non-positive", () => {
    expect(() => assertPayable(money(), 10001n)).toThrow(/FEE_OVERPAYMENT/);
    expect(() => assertPayable(money({ paidMinor: 10000n }), 1n)).toThrow(/FEE_NOTHING_DUE/);
    expect(() => assertPayable(money(), 0n)).toThrow(/> 0/);
    expect(() => assertPayable(money(), 10000n)).not.toThrow();
  });
  it("assertRefundable caps at the unrefunded payment amount", () => {
    expect(() => assertRefundable({ amountMinor: 10000n, refundedMinor: 2500n }, 7501n)).toThrow(/FEE_REFUND_EXCEEDS/);
    expect(() => assertRefundable({ amountMinor: 10000n, refundedMinor: 2500n }, 7500n)).not.toThrow();
  });
  it("maker-checker + adjustment transitions", () => {
    expect(() => assertDeciderNotRequester("u1", "u1")).toThrow(/MAKER_CHECKER_VIOLATION/);
    expect(() => assertDeciderNotRequester("u1", "u2")).not.toThrow();
    expect(() => assertAdjustmentTransition("requested", "approved")).not.toThrow();
    expect(() => assertAdjustmentTransition("approved", "rejected")).toThrow(/FEE_INVALID_TRANSITION/);
  });
});

describe("receipt, fiscal year, reconciliation, ids, display", () => {
  it("Indian fiscal year Apr–Mar", () => {
    expect(fiscalYearOf("2027-01-02")).toBe("2026-27");
    expect(fiscalYearOf("2026-04-01")).toBe("2026-27");
    expect(fiscalYearOf("2026-03-31")).toBe("2025-26");
    expect(fiscalYearOf("2099-12-31")).toBe("2099-00");
    expect(() => fiscalYearOf("nope")).toThrow();
  });
  it("receipt number format", () => {
    expect(formatReceiptNo("2026-27", 1)).toBe("CF/2026-27/000001");
    expect(formatReceiptNo("2026-27", 123456)).toBe("CF/2026-27/123456");
  });
  it("reconcile is exact BigInt equality", () => {
    expect(reconcile(10000n, 10000n)).toBe("matched");
    expect(reconcile(10000n, 9999n)).toBe("mismatched");
  });
  it("formatRupees is display-only integer math", () => {
    expect(formatRupees(10000n)).toBe("₹100.00");
    expect(formatRupees(12345678n)).toBe("₹123,456.78"); // western grouping, integer math only
    expect(formatRupees(5n)).toBe("₹0.05");
  });
  it("bigintsToStrings is deep and leaves Dates/strings intact", () => {
    const d = new Date(0);
    expect(bigintsToStrings({ a: 1n, b: [2n, { c: 3n }], d, e: "x", f: null })).toEqual({ a: "1", b: ["2", { c: "3" }], d, e: "x", f: null });
    expect(() => JSON.stringify(bigintsToStrings({ a: 1n }))).not.toThrow();
    expect(() => JSON.stringify({ a: 1n })).toThrow();
  });
  it("deterministic ids are stable and scope-sensitive", () => {
    const s = { feeType: "filing", caseType: "civil", courtId: null, action: null, effectiveFrom: "2026-04-01" };
    expect(deriveScheduleId(T, s)).toBe(deriveScheduleId(T, s));
    expect(deriveScheduleId(T, s)).not.toBe(deriveScheduleId(T, { ...s, effectiveFrom: "2027-04-01" }));
    expect(deriveAssessmentId(T, "filing", COURT, "filing", null)).toBe(deriveAssessmentId(T, "filing", COURT, "filing", null));
    expect(derivePaymentId(T, COURT, "CH-1")).not.toBe(derivePaymentId(T, COURT, "CH-2"));
  });
});
