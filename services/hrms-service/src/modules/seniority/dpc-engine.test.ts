import { describe, it, expect } from "vitest";
import { rankSeniority, screenCandidate, assignPanel, monthsBetween, type SeniorityCandidate } from "./dpc-engine.js";

const mk = (o: Partial<SeniorityCandidate> & { employeeId: string }): SeniorityCandidate => ({
  employeeNo: o.employeeId, fullName: o.employeeId, designationId: "d", departmentId: "x", dateOfJoining: "2015-06-01", dateOfBirth: "1985-01-01",
  dateInGrade: "2015-06-01", rosterPoint: null, ...o,
});

describe("seniority ranking", () => {
  const people = [
    mk({ employeeId: "e", dateInGrade: "2016-01-01" }),
    mk({ employeeId: "d", dateOfBirth: "1988-01-01", rosterPoint: 4 }),
    mk({ employeeId: "c", dateOfBirth: "1988-01-01", rosterPoint: 9 }),
    mk({ employeeId: "b", dateOfBirth: "1985-03-10" }),
    mk({ employeeId: "a", dateInGrade: "2014-01-01" }),
    mk({ employeeId: "f", dateOfBirth: "1988-01-01", rosterPoint: 9 }),
  ];
  it("orders by date in grade, then date of birth, then roster point, then employee number", () => {
    expect(rankSeniority(people).map((r) => r.employeeId)).toEqual(["a", "b", "d", "c", "f", "e"]);
  });
  it("is deterministic whatever the input order", () => {
    const base = rankSeniority(people).map((r) => r.employeeId);
    for (let i = 0; i < 20; i++) {
      const shuffled = [...people].sort(() => Math.random() - 0.5);
      expect(rankSeniority(shuffled).map((r) => r.employeeId)).toEqual(base);
    }
  });
  it("orders unpadded employee numbers naturally (E9 before E10)", () => {
    const r = rankSeniority([mk({ employeeId: "1", employeeNo: "E10" }), mk({ employeeId: "2", employeeNo: "E9" }), mk({ employeeId: "3", employeeNo: "E100" })]);
    expect(r.map((x) => x.employeeNo)).toEqual(["E9", "E10", "E100"]);
    expect(r[1]!.tieBreakTrace).toBe("after #1 on employee_no");
  });
  it("records which key separated an officer from the one above", () => {
    const r = rankSeniority(people);
    expect(r[0]!.tieBreakTrace).toBe("first in list");
    expect(r[1]!.tieBreakTrace).toBe("after #1 on date_in_grade");
    expect(r[2]!.tieBreakTrace).toBe("after #2 on date_of_birth");
    expect(r[3]!.tieBreakTrace).toBe("after #3 on roster_point");
    expect(r[4]!.tieBreakTrace).toBe("after #4 on employee_no");
  });
  it("ranks an unknown date of birth and an unassigned roster point last in their tier", () => {
    const r = rankSeniority([mk({ employeeId: "x", dateOfBirth: null }), mk({ employeeId: "y", dateOfBirth: "1990-01-01" })]);
    expect(r.map((x) => x.employeeId)).toEqual(["y", "x"]);
  });
});

describe("DPC screening and panel", () => {
  const base = { dateInGrade: "2020-01-01", asOf: "2026-12-31", minQualifyingYears: 3, aparYears: 5, aparBenchmarkGrade: 7, employeeStatus: "confirmed" };
  it("counts whole months of service", () => {
    expect(monthsBetween("2020-01-15", "2026-01-14")).toBe(71);
    expect(monthsBetween("2020-01-15", "2026-01-15")).toBe(72);
  });
  it("eligible with the service and every APAR in the window at benchmark", () => {
    expect(screenCandidate({ ...base, aparGradesNewestFirst: [8, 8, 7.5, 9, 7] })).toMatchObject({ eligible: true, aparCount: 5, aparMin: 7 });
  });
  it("states every reason when not eligible", () => {
    const r = screenCandidate({ ...base, dateInGrade: "2025-06-01", aparGradesNewestFirst: [8, 6], employeeStatus: "suspended" });
    expect(r.eligible).toBe(false);
    expect(r.reasons).toHaveLength(4);
  });
  it("only the latest window of APARs counts", () => {
    expect(screenCandidate({ ...base, aparGradesNewestFirst: [8, 8, 8, 8, 8, 3, 3] }).eligible).toBe(true);
  });
  it("empanels the first N fit officers by seniority; unfit, deferred and ineligible get no position", () => {
    const rows = [
      { employeeId: "a", seniorityRank: 1, eligible: true, recommendation: "unfit" as const },
      { employeeId: "b", seniorityRank: 2, eligible: true, recommendation: "fit" as const },
      { employeeId: "c", seniorityRank: 3, eligible: false, recommendation: "pending" as const },
      { employeeId: "d", seniorityRank: 4, eligible: true, recommendation: "fit" as const },
      { employeeId: "e", seniorityRank: 5, eligible: true, recommendation: "fit" as const },
      { employeeId: "f", seniorityRank: 6, eligible: true, recommendation: "deferred" as const },
    ];
    const p = assignPanel(rows, 2);
    expect(p.get("b")).toEqual({ panelPosition: 1, empanelled: true });
    expect(p.get("d")).toEqual({ panelPosition: 2, empanelled: true });
    for (const k of ["a", "c", "e", "f"]) expect(p.get(k)).toEqual({ panelPosition: null, empanelled: false });
  });
});
