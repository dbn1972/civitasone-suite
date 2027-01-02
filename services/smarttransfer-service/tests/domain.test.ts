/** Pure-domain tests: eligibility rules, draw determinism, solver replay, order numbering. No DB needed. */
import { describe, it, expect } from "vitest";
import { evaluateEligibility, wholeYearsBetween } from "../src/modules/request/domain.js";
import { runDraw, ticketOf, derivedSeed, validRanking } from "../src/modules/preference/domain.js";
import { solve, snapshotHash } from "../src/modules/run/domain.js";
import { financialYear, formatOrderNumber, sodViolation } from "../src/modules/order/domain.js";
import { appealSodViolation, withinAppealWindow } from "../src/modules/appeal/domain.js";
import { addMonthsUtc } from "../src/modules/joining/domain.js";

const asOf = new Date("2026-08-01T00:00:00.000Z");
const base = { profile: { cadre: "A", district: "Cuttack", currentPostSince: "2020-01-01T00:00:00.000Z", disciplinaryHold: false }, target: { district: "Ganjam" } };

describe("eligibility", () => {
  it("whole years floor on the anniversary", () => {
    expect(wholeYearsBetween(new Date("2023-08-02T00:00:00Z"), asOf)).toBe(2);
    expect(wholeYearsBetween(new Date("2023-08-01T00:00:00Z"), asOf)).toBe(3);
  });
  it("inter-district passes / fails with stable codes", () => {
    expect(evaluateEligibility("inter_district", base, asOf).eligible).toBe(true);
    expect(evaluateEligibility("inter_district", { ...base, target: { district: "Cuttack" } }, asOf).reasons).toEqual(["SAME_DISTRICT"]);
    expect(evaluateEligibility("inter_district", { ...base, target: { district: "Ganjam", cadre: "B" } }, asOf).reasons).toEqual(["CADRE_MISMATCH"]);
  });
  it("is a pure function of its inputs", () => {
    expect(evaluateEligibility("deputation", { ...base, target: {} }, asOf)).toEqual(evaluateEligibility("deputation", { ...base, target: {} }, asOf));
  });
});

describe("draw", () => {
  it("is order-independent, seeded and reproducible; different seeds can differ", () => {
    const c = ["e3", "e1", "e2", "e4"];
    expect(runDraw(42, "p", c, 2)).toEqual(runDraw(42, "p", [...c].reverse(), 2));
    expect(ticketOf(42, "p", "e1")).toMatch(/^[0-9a-f]{64}$/);
    const winners = new Set(Array.from({ length: 40 }, (_, s) => runDraw(s, "p", c, 1).winners[0]));
    expect(winners.size).toBeGreaterThan(1);
  });
  it("derived seed is a pure function of (cycle, post)", () => {
    expect(derivedSeed("c", "p")).toBe(derivedSeed("c", "p"));
    expect(derivedSeed("c", "p")).not.toBe(derivedSeed("c", "q"));
  });
  it("ranking validity", () => {
    expect(validRanking([{ postId: "a", rank: 1 }, { postId: "b", rank: 2 }])).toBe(true);
    expect(validRanking([{ postId: "a", rank: 1 }, { postId: "b", rank: 3 }])).toBe(false);
    expect(validRanking([{ postId: "a", rank: 1 }, { postId: "a", rank: 2 }])).toBe(false);
  });
});

describe("solver", () => {
  const input = {
    seed: 9,
    capacity: { P1: 1, P2: 1 },
    entries: [
      { employeeId: "a", requestId: "ra", ranking: [{ postId: "P1", rank: 1 }, { postId: "P2", rank: 2 }] },
      { employeeId: "b", requestId: "rb", ranking: [{ postId: "P1", rank: 1 }, { postId: "P2", rank: 2 }] },
      { employeeId: "c", requestId: "rc", ranking: [{ postId: "P1", rank: 1 }] },
    ],
    draws: [],
  };
  it("respects capacity, is replayable and input-order independent", () => {
    const o = solve(input);
    expect(o.assignments.length).toBe(2);
    expect(o.unassigned.length).toBe(1);
    expect(solve({ ...input, entries: [...input.entries].reverse() }).outputHash).toBe(o.outputHash);
    expect(snapshotHash({ ...input, entries: [...input.entries].reverse() })).toBe(snapshotHash(input));
  });
  it("draw winners are honoured before the seeded order", () => {
    const o = solve({ ...input, draws: [{ postId: "P1", winners: ["c"] }] });
    expect(o.assignments.find((a) => a.employeeId === "c")).toMatchObject({ postId: "P1", source: "draw" });
  });
});

describe("order + appeal rules", () => {
  it("financial year + number format", () => {
    expect(financialYear("2026-03-31")).toBe("2025-26");
    expect(financialYear("2026-04-01")).toBe("2026-27");
    expect(formatOrderNumber("TRF-ID/2026-27", 7)).toBe("TRF-ID/2026-27/00007");
  });
  it("SoD: maker, requester and employee are barred", () => {
    const o = { makerId: "m", employeeId: "e" };
    expect(sodViolation("m", o, "r")).toBe("MAKER");
    expect(sodViolation("r", o, "r")).toBe("REQUESTER");
    expect(sodViolation("e", o, "r")).toBe("EMPLOYEE");
    expect(sodViolation("x", o, "r")).toBeNull();
    expect(appealSodViolation("a", { makerId: "m", approvedBy: "a", employeeId: "e" })).toBe("APPROVER");
  });
  it("appeal window + deputation repatriation date", () => {
    const now = new Date("2026-09-20T00:00:00Z");
    expect(withinAppealWindow(new Date("2026-09-01T00:00:00Z"), now)).toBe(true);
    expect(withinAppealWindow(new Date("2026-08-01T00:00:00Z"), now)).toBe(false);
    expect(addMonthsUtc("2026-11-05T10:00:00.000Z", 36)).toBe("2029-11-05");
    expect(addMonthsUtc("2026-01-31T00:00:00.000Z", 1)).toBe("2026-02-28");
  });
});
