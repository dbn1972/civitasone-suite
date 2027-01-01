/** court-officer pure domain (§8.1/§8.2/§41/§47) — no I/O. */
import { describe, it, expect } from "vitest";
import {
  DEFAULT_OFFICER_DESIGNATIONS, deriveOfficerId, deriveAssignmentId, isActiveOn, periodsOverlap, isOpen,
  findAssignmentConflict, assertNoConflict, assertEndable, transferCloseDate, assertSubstituteWithin,
  assertOfficerAssignable, assertDesignationAllowed, assertPeriod, resolveHolders, sortHistory, addDaysIso,
  OfficerRuleError, type AssignmentLike,
} from "../src/modules/court-officer/domain.js";
import { effectiveAllowed } from "../src/modules/config-registry/domain.js";

const T = "aaaaaaaa-1111-4000-8000-000000000001";
const O1 = "11111111-0000-4000-8000-000000000001";
const O2 = "11111111-0000-4000-8000-000000000002";
const C1 = "22222222-0000-4000-8000-000000000001";
const C2 = "22222222-0000-4000-8000-000000000002";

const a = (id: string, over: Partial<AssignmentLike> = {}): AssignmentLike => ({
  id, officerId: O1, courtId: C1, designation: "tehsildar", assignmentType: "regular",
  effectiveFrom: "2026-04-01", effectiveTo: null, endedAt: null, ...over,
});

describe("designations are data, not an enum (§47)", () => {
  it("the §8.1 fallback covers every role in the spec", () => {
    for (const r of ["presiding_officer", "judge", "collector", "additional_collector", "sdm", "tehsildar", "naib_tehsildar",
      "member", "chairperson", "court_reader", "court_clerk", "filing_clerk", "nazir", "record_keeper", "bench_assistant",
      "stenographer", "process_server", "legal_officer", "court_manager", "system_administrator"]) {
      expect(DEFAULT_OFFICER_DESIGNATIONS).toContain(r);
    }
  });
  it("tenant config REPLACES the fallback (add bespoke / restrict)", () => {
    const allowed = effectiveAllowed(["tribunal_registrar", "tehsildar"], DEFAULT_OFFICER_DESIGNATIONS);
    expect(() => assertDesignationAllowed("tribunal_registrar", allowed)).not.toThrow();
    expect(() => assertDesignationAllowed("judge", allowed)).toThrowError(/OFFICER_INVALID_DESIGNATION/);
    expect(() => assertDesignationAllowed("judge", effectiveAllowed([], DEFAULT_OFFICER_DESIGNATIONS))).not.toThrow();
  });
});

describe("deterministic ids", () => {
  it("officer id is stable and code-case-insensitive", () => {
    expect(deriveOfficerId(T, "UP-TEH-0412")).toBe(deriveOfficerId(T, " up-teh-0412 "));
    expect(deriveOfficerId(T, "UP-TEH-0412")).not.toBe(deriveOfficerId(T, "UP-TEH-0413"));
  });
  it("assignment id varies with each identity component", () => {
    const k = { officerId: O1, courtId: C1, designation: "tehsildar", assignmentType: "regular", effectiveFrom: "2026-04-01" };
    expect(deriveAssignmentId(T, k)).toBe(deriveAssignmentId(T, { ...k }));
    expect(deriveAssignmentId(T, k)).not.toBe(deriveAssignmentId(T, { ...k, courtId: C2 }));
    expect(deriveAssignmentId(T, k)).not.toBe(deriveAssignmentId(T, { ...k, effectiveFrom: "2026-04-02" }));
  });
});

describe("effective-period arithmetic (inclusive, open-ended = null)", () => {
  it("isActiveOn respects both inclusive bounds", () => {
    const x = { effectiveFrom: "2026-04-01", effectiveTo: "2026-06-30" };
    expect(isActiveOn(x, "2026-03-31")).toBe(false);
    expect(isActiveOn(x, "2026-04-01")).toBe(true);
    expect(isActiveOn(x, "2026-06-30")).toBe(true);
    expect(isActiveOn(x, "2026-07-01")).toBe(false);
    expect(isActiveOn({ effectiveFrom: "2026-04-01", effectiveTo: null }, "2099-01-01")).toBe(true);
  });
  it("periodsOverlap handles adjacency and open ends", () => {
    expect(periodsOverlap("2026-01-01", "2026-03-31", "2026-04-01", null)).toBe(false);
    expect(periodsOverlap("2026-01-01", "2026-04-01", "2026-04-01", null)).toBe(true);
    expect(periodsOverlap("2026-01-01", null, "2030-01-01", "2030-02-01")).toBe(true);
  });
  it("addDaysIso is leap-year correct", () => {
    expect(addDaysIso("2028-03-01", -1)).toBe("2028-02-29");
  });
  it("isOpen: not ended and not lapsed", () => {
    expect(isOpen({ effectiveTo: null, endedAt: null }, "2026-09-01")).toBe(true);
    expect(isOpen({ effectiveTo: "2026-08-31", endedAt: null }, "2026-09-01")).toBe(false);
    expect(isOpen({ effectiveTo: null, endedAt: new Date() }, "2026-09-01")).toBe(false);
  });
  it("assertPeriod rejects reversed / invalid dates", () => {
    expect(() => assertPeriod("2026-05-02", "2026-05-01")).toThrowError(/ASSIGNMENT_INVALID/);
    expect(() => assertPeriod("2026-02-30", null)).toThrowError(/ASSIGNMENT_INVALID/);
    expect(() => assertPeriod("2026-05-01", null)).not.toThrow();
  });
});

describe("overlap rules", () => {
  const existing = [a("r1", { effectiveFrom: "2026-04-01", effectiveTo: "2026-12-31" })];
  const cand = { officerId: O1, courtId: C2, designation: "sdm", assignmentType: "regular", effectiveFrom: "2026-10-01", effectiveTo: null };
  it("one officer cannot hold two overlapping REGULAR posts (even in different courts)", () => {
    expect(findAssignmentConflict(existing, cand)?.id).toBe("r1");
    expect(() => assertNoConflict(existing, cand)).toThrowError(/ASSIGNMENT_CONFLICT/);
  });
  it("…but a non-overlapping successor is fine, and ignoreId lets a transfer supersede its predecessor", () => {
    expect(findAssignmentConflict(existing, { ...cand, effectiveFrom: "2027-01-01" })).toBeUndefined();
    expect(findAssignmentConflict(existing, cand, "r1")).toBeUndefined();
  });
  it("an ENDED record keeps its recorded period and still blocks an overlap", () => {
    const ended = [a("r0", { effectiveFrom: "2026-01-01", effectiveTo: "2026-03-31", endedAt: new Date() })];
    expect(findAssignmentConflict(ended, { ...cand, effectiveFrom: "2026-03-31" })?.id).toBe("r0");
    expect(findAssignmentConflict(ended, { ...cand, effectiveFrom: "2026-04-01" })).toBeUndefined();
  });
  it("additional charge may overlap the regular post but not duplicate itself for the same court+designation", () => {
    const ac = { ...cand, assignmentType: "additional_charge" };
    expect(findAssignmentConflict(existing, ac)).toBeUndefined();
    const withAc = [...existing, a("ac1", { assignmentType: "additional_charge", courtId: C2, designation: "sdm", effectiveFrom: "2026-09-01", effectiveTo: null })];
    expect(findAssignmentConflict(withAc, ac)?.id).toBe("ac1");
    expect(findAssignmentConflict(withAc, { ...ac, courtId: C1 })).toBeUndefined();
  });
});

describe("close / transfer / substitute rules", () => {
  it("ending may shorten but never lengthen, and never predate the start", () => {
    const open = a("x", { effectiveFrom: "2026-04-01", effectiveTo: "2026-12-31" });
    expect(() => assertEndable(open, "2026-08-15")).not.toThrow();
    expect(() => assertEndable(open, "2027-01-01")).toThrowError(/lengthen/);
    expect(() => assertEndable(open, "2026-03-31")).toThrowError(/ASSIGNMENT_INVALID/);
    expect(() => assertEndable({ ...open, endedAt: new Date() }, "2026-08-15")).toThrowError(/ASSIGNMENT_ALREADY_ENDED/);
    expect(() => assertEndable(a("o"), "2099-01-01")).not.toThrow();
  });
  it("transfer closes the predecessor the day before the new start", () => {
    expect(transferCloseDate(a("x"), "2026-09-01")).toBe("2026-08-31");
    expect(() => transferCloseDate(a("x"), "2026-04-01")).toThrowError(/must fall after/);
    expect(() => transferCloseDate(a("x", { effectiveTo: "2026-06-30" }), "2026-09-01")).toThrowError(/already ended/);
    expect(() => transferCloseDate(a("x", { endedAt: new Date() }), "2026-09-01")).toThrowError(/ASSIGNMENT_ALREADY_ENDED/);
  });
  it("a substitute must sit inside the covered assignment's period", () => {
    const orig = a("x", { effectiveFrom: "2026-04-01", effectiveTo: "2026-12-31" });
    expect(() => assertSubstituteWithin(orig, "2026-05-01", "2026-05-10")).not.toThrow();
    expect(() => assertSubstituteWithin(orig, "2026-05-01", null)).toThrowError(/within/);
    expect(() => assertSubstituteWithin(orig, "2026-03-01", "2026-03-05")).toThrowError(/within/);
    expect(() => assertSubstituteWithin(a("y"), "2026-05-01", null)).not.toThrow();
  });
  it("an officer must be active and the period inside their active period", () => {
    const o = { status: "active", activeFrom: "2026-01-01", activeTo: "2027-12-31" };
    expect(() => assertOfficerAssignable(o, "2026-04-01", "2027-06-30")).not.toThrow();
    expect(() => assertOfficerAssignable({ ...o, status: "inactive" }, "2026-04-01", null)).toThrowError(/OFFICER_NOT_ACTIVE/);
    expect(() => assertOfficerAssignable(o, "2025-12-31", null)).toThrowError(/precedes/);
    expect(() => assertOfficerAssignable(o, "2026-04-01", null)).toThrowError(/beyond/);
    expect(() => assertOfficerAssignable(o, "2026-04-01", "2028-01-01")).toThrowError(OfficerRuleError);
  });
});

describe("as-of resolution", () => {
  const hist = [
    a("old", { effectiveFrom: "2024-04-01", effectiveTo: "2026-03-31", endedAt: new Date() }),
    a("cur", { officerId: O1, effectiveFrom: "2026-04-01" }),
    a("sub", { officerId: O2, assignmentType: "substitute", substituteForAssignmentId: "cur", effectiveFrom: "2026-05-01", effectiveTo: "2026-05-10" }),
  ];
  it("who held the court on a past date", () => {
    expect(resolveHolders(hist, "2025-06-01").map((h) => h.id)).toEqual(["old"]);
  });
  it("on the day the predecessor closed vs the successor opened there is no gap or double-hold", () => {
    expect(resolveHolders(hist, "2026-03-31").map((h) => h.id)).toEqual(["old"]);
    expect(resolveHolders(hist, "2026-04-01").map((h) => h.id)).toEqual(["cur"]);
  });
  it("flags the covered holder while a substitute is active, and only then", () => {
    const during = resolveHolders(hist, "2026-05-05");
    expect(during.map((h) => h.id).sort()).toEqual(["cur", "sub"]);
    expect(during.find((h) => h.id === "cur")).toMatchObject({ covered: true, coveredBy: ["sub"] });
    expect(during.find((h) => h.id === "sub")).toMatchObject({ covered: false, coveredBy: [] });
    expect(resolveHolders(hist, "2026-05-11").find((h) => h.id === "cur")?.covered).toBe(false);
  });
  it("sortHistory is oldest-first and stable", () => {
    expect(sortHistory(hist).map((h) => h.id)).toEqual(["old", "cur", "sub"]);
  });
});
