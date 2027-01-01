import { describe, it, expect } from "vitest";
import {
  defaultAttribution, assertAdjournmentTransition, assertAdjournmentChecker, assertHearingAdjournable,
  assertNextDateValid, assertCostAllowed, assertRequesterKindAllowed, resolveAdjournmentPolicy, adjournmentPolicyConfigKeys,
  DEFAULT_ADJOURNMENT_POLICY, computeImpact, evaluateAlerts, deriveAdjournmentId, DEFAULT_REQUESTER_KINDS,
} from "../src/modules/adjournment/domain.js";

const T = "11111111-1111-1111-1111-111111111111";
const H = "22222222-2222-2222-2222-222222222222";

describe("adjournment domain — vocabulary & lifecycle", () => {
  it("attributes delay from the requester kind; bespoke kinds default to party", () => {
    expect(defaultAttribution("litigant")).toBe("party");
    expect(defaultAttribution("advocate")).toBe("advocate");
    expect(defaultAttribution("administrative")).toBe("administrative");
    expect(defaultAttribution("court")).toBe("court");
    expect(defaultAttribution("legal_aid_counsel")).toBe("party");
  });
  it("requester kind must be in the effective allowed set", () => {
    const allowed = new Set<string>(DEFAULT_REQUESTER_KINDS);
    expect(() => assertRequesterKindAllowed("advocate", allowed)).not.toThrow();
    expect(() => assertRequesterKindAllowed("stranger", allowed)).toThrow(/ADJOURNMENT_INVALID/);
  });
  it("requested → approved|rejected only; decided states are terminal", () => {
    expect(() => assertAdjournmentTransition("requested", "approved")).not.toThrow();
    expect(() => assertAdjournmentTransition("requested", "rejected")).not.toThrow();
    expect(() => assertAdjournmentTransition("approved", "rejected")).toThrow(/ADJOURNMENT_INVALID_TRANSITION/);
    expect(() => assertAdjournmentTransition("rejected", "approved")).toThrow(/ADJOURNMENT_INVALID_TRANSITION/);
  });
  it("maker-checker: the requester cannot decide", () => {
    expect(() => assertAdjournmentChecker("a", "a", "a")).toThrow(/MAKER_CHECKER_VIOLATION/);
    expect(() => assertAdjournmentChecker("a", "a", "b")).not.toThrow();
    expect(() => assertAdjournmentChecker("a", "c", "c")).toThrow(/MAKER_CHECKER_VIOLATION/); // last amender
    expect(() => assertAdjournmentChecker("a", null, "b")).not.toThrow();
  });
  it("only scheduled/adjourned hearings can carry an adjournment", () => {
    expect(() => assertHearingAdjournable("scheduled")).not.toThrow();
    expect(() => assertHearingAdjournable("adjourned")).not.toThrow();
    expect(() => assertHearingAdjournable("held")).toThrow(/HEARING_INVALID_TRANSITION/);
    expect(() => assertHearingAdjournable("cancelled")).toThrow(/HEARING_INVALID_TRANSITION/);
  });
  it("next date must be a real date on/after the request date", () => {
    expect(() => assertNextDateValid("2027-02-01", "2027-01-02")).not.toThrow();
    expect(() => assertNextDateValid("2027-01-02", "2027-01-02")).not.toThrow();
    expect(() => assertNextDateValid("2027-01-01", "2027-01-02")).toThrow(/before the request date/);
    expect(() => assertNextDateValid("2027-02-30", "2027-01-02")).toThrow(/not a valid date/);
  });
  it("cost: non-negative paise; only on approval", () => {
    expect(() => assertCostAllowed("approved", 50000n)).not.toThrow();
    expect(() => assertCostAllowed("approved", -1n)).toThrow(/negative/);
    expect(() => assertCostAllowed("rejected", 100n)).toThrow(/only be imposed when/);
    expect(() => assertCostAllowed("rejected", 0n)).not.toThrow();
  });
});

describe("adjournment domain — policy (§47)", () => {
  it("falls back to documented defaults", () => {
    expect(resolveAdjournmentPolicy([undefined, undefined])).toEqual(DEFAULT_ADJOURNMENT_POLICY);
  });
  it("resolves per field, case-type key before default; malformed values are skipped", () => {
    const p = resolveAdjournmentPolicy([{ maxPerCase: 5, ageingCriticalDays: "bad" }, { maxPerCase: 2, ageingCriticalDays: 400, repeatPartyThreshold: 4 }]);
    expect(p).toEqual({ ...DEFAULT_ADJOURNMENT_POLICY, maxPerCase: 5, ageingCriticalDays: 400, repeatPartyThreshold: 4 });
  });
  it("config keys: case type (when safe) then default", () => {
    expect(adjournmentPolicyConfigKeys("civil")).toEqual(["civil", "default"]);
    expect(adjournmentPolicyConfigKeys("bad key!")).toEqual(["default"]);
    expect(adjournmentPolicyConfigKeys(null)).toEqual(["default"]);
  });
});

describe("adjournment domain — SLA & limitation impact (projection only)", () => {
  const base = { hearingDate: "2027-01-10", nextHearingDate: "2027-02-10", sla: { targetDate: "2027-03-01", status: "running" }, limitationDueDate: "2027-02-28" };
  it("no breach when the next date is inside both horizons", () => {
    expect(computeImpact(base)).toMatchObject({ delayDays: 31, slaBreachProjected: false, limitationAtRisk: false, slaDaysToTargetAfter: 19, limitationDaysToDueAfter: 18 });
  });
  it("projects an SLA breach and limitation exposure when the next date lands past them", () => {
    const i = computeImpact({ ...base, nextHearingDate: "2027-03-15" });
    expect(i).toMatchObject({ slaBreachProjected: true, slaDaysToTargetAfter: -14, limitationAtRisk: true, limitationDaysToDueAfter: -15 });
  });
  it("a met/breached SLA and an absent clock contribute nothing", () => {
    expect(computeImpact({ ...base, sla: { targetDate: "2027-01-01", status: "met" }, limitationDueDate: null, nextHearingDate: "2027-03-15" }))
      .toMatchObject({ slaBreachProjected: false, slaTargetDate: null, limitationAtRisk: false, limitationDueDate: null });
  });
  it("delay is 0 without a hearing date or when moved backwards", () => {
    expect(computeImpact({ ...base, hearingDate: null }).delayDays).toBe(0);
    expect(computeImpact({ ...base, hearingDate: "2027-03-01" }).delayDays).toBe(0);
  });
});

describe("adjournment domain — alerts (§20)", () => {
  const a = {
    policy: DEFAULT_ADJOURNMENT_POLICY, previousApprovedCount: 0, requesterCount: 1, caseFilingDate: "2026-06-01",
    reservedOn: null, impact: null, asOf: "2027-01-02",
  };
  it("no flags for a fresh, in-policy request", () => expect(evaluateAlerts(a)).toEqual([]));
  it("limit exceeded when this would be adjournment #(max+1)", () => {
    expect(evaluateAlerts({ ...a, previousApprovedCount: 2 })).toEqual([]);
    expect(evaluateAlerts({ ...a, previousApprovedCount: 3 })).toEqual(["ADJOURNMENT_LIMIT_EXCEEDED"]);
  });
  it("ageing critical beyond the configured age", () => {
    expect(evaluateAlerts({ ...a, caseFilingDate: "2024-12-01" })).toEqual(["AGEING_CRITICAL"]);
    expect(evaluateAlerts({ ...a, caseFilingDate: null })).toEqual([]);
  });
  it("repeat party at the threshold", () => expect(evaluateAlerts({ ...a, requesterCount: 2 })).toEqual(["REPEAT_PARTY_ADJOURNMENTS"]));
  it("order reserved beyond the threshold", () => {
    expect(evaluateAlerts({ ...a, reservedOn: "2026-12-01" })).toEqual([]);
    expect(evaluateAlerts({ ...a, reservedOn: "2026-10-01" })).toEqual(["ORDER_RESERVED_BEYOND_THRESHOLD"]);
  });
  it("disposal at risk only with a projected breach/exposure", () => {
    const impact = computeImpact({ hearingDate: null, nextHearingDate: "2027-05-01", sla: { targetDate: "2027-03-01", status: "running" }, limitationDueDate: null });
    expect(evaluateAlerts({ ...a, impact })).toEqual(["DISPOSAL_AT_RISK"]);
  });
});

describe("adjournment domain — ids", () => {
  it("deterministic per (tenant, hearing, seq)", () => {
    expect(deriveAdjournmentId(T, H, 0)).toBe(deriveAdjournmentId(T, H, 0));
    expect(deriveAdjournmentId(T, H, 0)).not.toBe(deriveAdjournmentId(T, H, 1));
  });
});
