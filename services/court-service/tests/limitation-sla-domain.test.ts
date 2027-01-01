/**
 * limitation-sla pure domain — limitation due-date math + condonation, SLA pause/resume/breach,
 * reserved-order overdue, config resolution, and the calendar-rollover regressions (leap years,
 * month ends, 2027 rollover). No DB, no wall clock: every date is an explicit argument.
 */
import { describe, it, expect } from "vitest";
import {
  isValidIsoDate, addDaysIso, diffDays, istDateOf,
  parseLimitationRule, resolveLimitationRule, limitationConfigKeys, DEFAULT_LIMITATION_RULES,
  resolveReservedMaxDays, DEFAULT_RESERVED_MAX_DAYS, reservedLimitConfigKeys, resolveSlaPauseStatuses, DEFAULT_SLA_PAUSE_STATUSES,
  computeDueDate, newClock, isTimeBarred, delayDays, evaluateClockStatus, daysRemaining, isExpiring,
  validateCondonationRequest, assertCondonationChecker, assertCondonationTransition, applyCondonation,
  newSla, pauseSla, resumeSla, completeSla, evaluateSla, slaTargetDate, slaStoredTarget, pausedDaysAsOf, slaActionForStatusChange,
  computeExpectedPronouncement, evaluateReserved, assertReservedTransition, assertValidExtension, isReservedOpen,
  deriveClockId, deriveCondonationId, deriveSlaId, deriveReservedId, deriveLimitationDefectId, APPEAL_TYPE_TRIGGER,
} from "../src/modules/limitation-sla/domain.js";

const T = "aaaaaaaa-1111-4000-8000-000000000001";
const C = "bbbbbbbb-1111-4000-8000-000000000002";

describe("date-only helpers", () => {
  it("validates real calendar dates strictly", () => {
    expect(isValidIsoDate("2028-02-29")).toBe(true);
    expect(isValidIsoDate("2027-02-29")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    expect(isValidIsoDate("2026-2-3")).toBe(false);
    expect(isValidIsoDate(20260101)).toBe(false);
  });
  it("addDaysIso crosses month, leap day and year boundaries", () => {
    expect(addDaysIso("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDaysIso("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDaysIso("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIso("2026-12-31", 366)).toBe("2028-01-01");
    expect(addDaysIso("2027-03-01", -1)).toBe("2027-02-28");
  });
  it("addDaysIso rejects garbage instead of returning Invalid Date", () => {
    expect(() => addDaysIso("2027-02-30", 1)).toThrow(/INVALID_DATE/);
    expect(() => addDaysIso("2027-01-01", 1.5)).toThrow(/INVALID_DAYS/);
  });
  it("diffDays is sign-correct and DST/leap/rollover-safe", () => {
    expect(diffDays("2026-12-31", "2027-01-01")).toBe(1);
    expect(diffDays("2027-01-01", "2026-12-31")).toBe(-1);
    expect(diffDays("2028-02-28", "2028-03-01")).toBe(2);
    expect(diffDays("2027-02-28", "2027-03-01")).toBe(1);
    expect(diffDays("2026-01-01", "2027-01-01")).toBe(365);
    expect(diffDays("2027-01-01", "2028-01-01")).toBe(365);
    expect(diffDays("2028-01-01", "2029-01-01")).toBe(366);
    expect(diffDays("2027-05-05", "2027-05-05")).toBe(0);
  });
  it("istDateOf uses the INJECTED instant in IST (UTC evening = next IST day) — no wall clock", () => {
    expect(istDateOf(new Date("2026-12-31T20:30:00Z"))).toBe("2027-01-01");
    expect(istDateOf(new Date("2027-01-01T10:00:00Z"))).toBe("2027-01-01");
  });
});

describe("config-driven rule resolution (§47 — nothing hardcoded)", () => {
  it("probes the case-type key first, then the default key", () => {
    expect(limitationConfigKeys("revenue_appeal", "appeal_order_date")).toEqual(["revenue_appeal.appeal_order_date", "default.appeal_order_date"]);
    expect(limitationConfigKeys(null, "appeal_order_date")).toEqual(["default.appeal_order_date"]);
    expect(limitationConfigKeys("bad key!", "review_order_date")).toEqual(["default.review_order_date"]);
    expect(reservedLimitConfigKeys("civil")).toEqual(["civil", "default"]);
    expect(reservedLimitConfigKeys(undefined)).toEqual(["default"]);
  });
  it("a configured value overrides the default; malformed falls through; disabled stops the chain", () => {
    const specific = { periodDays: 45, condonable: false, maxCondonationDays: 10 };
    expect(resolveLimitationRule([specific, { periodDays: 60 }], "appeal_order_date"))
      .toEqual({ periodDays: 45, condonable: false, maxCondonationDays: 10 });
    expect(resolveLimitationRule([undefined, { periodDays: 60 }], "appeal_order_date"))
      .toEqual({ periodDays: 60, condonable: true, maxCondonationDays: null });
    expect(resolveLimitationRule([{ periodDays: -3 }, "junk", null], "appeal_order_date")).toEqual(DEFAULT_LIMITATION_RULES.appeal_order_date);
    expect(resolveLimitationRule([{ enabled: false }, { periodDays: 60 }], "appeal_order_date")).toBeNull();
    expect(resolveLimitationRule([], "filing_cause_of_action")).toBeNull(); // no default limitation for filing
  });
  it("parseLimitationRule discriminates absent/disabled/valid", () => {
    expect(parseLimitationRule(undefined)).toBeUndefined();
    expect(parseLimitationRule({ enabled: false })).toBeNull();
    expect(parseLimitationRule({ periodDays: 1.5 })).toBeUndefined();
    expect(parseLimitationRule({ periodDays: 30, maxCondonationDays: 0 })).toEqual({ periodDays: 30, condonable: true, maxCondonationDays: 0 });
  });
  it("reserved-order limit + sla pause statuses resolve from config with documented fallbacks", () => {
    expect(resolveReservedMaxDays([{ maxDays: 30 }, { maxDays: 90 }])).toBe(30);
    expect(resolveReservedMaxDays([undefined, { maxDays: "x" }])).toBe(DEFAULT_RESERVED_MAX_DAYS);
    expect(resolveReservedMaxDays([], 15)).toBe(15);
    expect(resolveSlaPauseStatuses({ pauseOnStatuses: ["stayed"] })).toEqual(["stayed"]);
    expect(resolveSlaPauseStatuses({ pauseOnStatuses: [1] })).toEqual(DEFAULT_SLA_PAUSE_STATUSES);
    expect(resolveSlaPauseStatuses(undefined)).toEqual(DEFAULT_SLA_PAUSE_STATUSES);
  });
  it("maps appeal types to trigger kinds", () => {
    expect(APPEAL_TYPE_TRIGGER.appeal).toBe("appeal_order_date");
    expect(APPEAL_TYPE_TRIGGER.revision).toBe("revision_order_date");
    expect(APPEAL_TYPE_TRIGGER.review).toBe("review_order_date");
  });
});

describe("limitation clock", () => {
  it("due date = trigger + period (30 days from 2026-12-15 lands in 2027)", () => {
    expect(computeDueDate("2026-12-15", 30)).toBe("2027-01-14");
    expect(computeDueDate("2028-01-30", 30)).toBe("2028-02-29"); // leap year
    expect(computeDueDate("2027-01-30", 30)).toBe("2027-03-01"); // non-leap
    expect(() => computeDueDate("2027-01-01", -1)).toThrow(/INVALID_PERIOD/);
  });
  it("filing ON the due date is in time; the next day is barred", () => {
    const c = newClock("2026-12-15", 30); // due 2027-01-14
    expect(isTimeBarred(c, "2027-01-14")).toBe(false);
    expect(isTimeBarred(c, "2027-01-15")).toBe(true);
    expect(delayDays(c, "2027-01-14")).toBe(0);
    expect(delayDays(c, "2027-01-20")).toBe(6);
  });
  it("a waived clock never bars", () => {
    expect(isTimeBarred({ dueDate: "2020-01-01", status: "waived" }, "2027-01-01")).toBe(false);
  });
  it("evaluateClockStatus: running → expired after the due date; condoned lapses again; waived sticky", () => {
    const c = newClock("2027-01-01", 10); // due 2027-01-11
    expect(evaluateClockStatus(c, "2027-01-11")).toBe("running");
    expect(evaluateClockStatus(c, "2027-01-12")).toBe("expired");
    expect(evaluateClockStatus({ ...c, status: "condoned", dueDate: "2027-01-20" }, "2027-01-15")).toBe("condoned");
    expect(evaluateClockStatus({ ...c, status: "condoned", dueDate: "2027-01-20" }, "2027-01-21")).toBe("expired");
    expect(evaluateClockStatus({ ...c, status: "waived" }, "2099-01-01")).toBe("waived");
  });
  it("daysRemaining / isExpiring window", () => {
    const c = newClock("2027-01-01", 10);
    expect(daysRemaining(c, "2027-01-08")).toBe(3);
    expect(isExpiring(c, "2027-01-08", 7)).toBe(true);
    expect(isExpiring(c, "2027-01-01", 7)).toBe(false);
    expect(isExpiring(c, "2027-01-12", 7)).toBe(false); // already past
    expect(isExpiring({ ...c, status: "expired" }, "2027-01-08", 7)).toBe(false);
  });
});

describe("delay condonation (§25.1)", () => {
  const rule = { condonable: true, maxCondonationDays: 30 };
  it("request must be positive, allowed and within the cap", () => {
    expect(() => validateCondonationRequest(rule, 30)).not.toThrow();
    expect(() => validateCondonationRequest(rule, 31)).toThrow(/CONDONATION_EXCEEDS_MAX/);
    expect(() => validateCondonationRequest(rule, 0)).toThrow(/INVALID_CONDONATION/);
    expect(() => validateCondonationRequest({ condonable: false, maxCondonationDays: null }, 5)).toThrow(/LIMITATION_NOT_CONDONABLE/);
    expect(() => validateCondonationRequest({ condonable: true, maxCondonationDays: null }, 9999)).not.toThrow();
  });
  it("maker-checker: decider must differ from applicant (case-insensitive) and both must exist", () => {
    expect(() => assertCondonationChecker("U-1", "u-1")).toThrow(/MAKER_CHECKER_VIOLATION/);
    expect(() => assertCondonationChecker("", "u-2")).toThrow(/MAKER_CHECKER_VIOLATION/);
    expect(() => assertCondonationChecker("u-1", null)).toThrow(/MAKER_CHECKER_VIOLATION/);
    expect(() => assertCondonationChecker("u-1", "u-2")).not.toThrow();
  });
  it("only filed → approved|rejected", () => {
    expect(() => assertCondonationTransition("filed", "approved")).not.toThrow();
    expect(() => assertCondonationTransition("filed", "rejected")).not.toThrow();
    expect(() => assertCondonationTransition("approved", "rejected")).toThrow(/INVALID_CONDONATION_TRANSITION/);
    expect(() => assertCondonationTransition("rejected", "approved")).toThrow();
  });
  it("approval extends from the ORIGINAL due date (never compounds) and clears the bar for the filing", () => {
    const clock = newClock("2026-12-15", 30); // original due 2027-01-14
    const a = applyCondonation(clock, { maxCondonationDays: null }, { grantedDays: 10, waive: false });
    expect(a).toEqual({ status: "condoned", dueDate: "2027-01-24", newDueDate: "2027-01-24" });
    const condoned = { ...clock, status: a.status, dueDate: a.dueDate };
    expect(isTimeBarred(condoned, "2027-01-20")).toBe(false);
    expect(isTimeBarred(condoned, "2027-01-25")).toBe(true);
    // a second application still measures from the original
    expect(applyCondonation(condoned, { maxCondonationDays: null }, { grantedDays: 5, waive: false }).dueDate).toBe("2027-01-19");
  });
  it("waiver lifts the bar; cap re-checked at approval", () => {
    const clock = newClock("2026-01-01", 30);
    expect(applyCondonation(clock, { maxCondonationDays: 5 }, { grantedDays: 0, waive: true }).status).toBe("waived");
    expect(() => applyCondonation(clock, { maxCondonationDays: 5 }, { grantedDays: 6, waive: false })).toThrow(/CONDONATION_EXCEEDS_MAX/);
    expect(() => applyCondonation(clock, { maxCondonationDays: null }, { grantedDays: 0, waive: false })).toThrow(/INVALID_CONDONATION/);
  });
});

describe("SLA tracker — pause / resume / breach", () => {
  it("target = start + slaDays; breach only strictly after the target", () => {
    const s = newSla("2026-12-01", 60); // target 2027-01-30
    expect(slaStoredTarget(s)).toBe("2027-01-30");
    expect(evaluateSla(s, "2027-01-30")).toMatchObject({ status: "running", remainingDays: 0, breachedOn: null });
    expect(evaluateSla(s, "2027-01-31")).toMatchObject({ status: "breached", remainingDays: -1, breachedOn: "2027-01-31" });
  });
  it("a pause accrues days and pushes the target out on resume", () => {
    const s = pauseSla(newSla("2027-01-01", 30), "2027-01-10");
    expect(s.status).toBe("paused");
    const r = resumeSla(s, "2027-01-20");
    expect(r).toMatchObject({ status: "running", pausedSince: null, pausedTotalDays: 10 });
    expect(slaStoredTarget(r)).toBe("2027-02-10"); // 2027-01-31 + 10
    expect(evaluateSla(r, "2027-02-10").status).toBe("running");
    expect(evaluateSla(r, "2027-02-11").status).toBe("breached");
  });
  it("a still-open pause keeps moving the target and can never breach", () => {
    const s = pauseSla(newSla("2027-01-01", 30), "2027-01-10"); // would have breached 2027-01-31
    expect(pausedDaysAsOf(s, "2027-03-01")).toBe(50);
    expect(slaTargetDate(s, "2027-03-01")).toBe("2027-03-22");
    expect(evaluateSla(s, "2027-03-01")).toMatchObject({ status: "paused", breachedOn: null });
  });
  it("multiple pause cycles accumulate", () => {
    let s = newSla("2027-01-01", 30);
    s = resumeSla(pauseSla(s, "2027-01-05"), "2027-01-08"); // +3
    s = resumeSla(pauseSla(s, "2027-01-15"), "2027-01-17"); // +2
    expect(s.pausedTotalDays).toBe(5);
    expect(slaStoredTarget(s)).toBe("2027-02-05");
  });
  it("illegal pause/resume transitions are rejected", () => {
    const s = newSla("2027-01-01", 30);
    expect(() => resumeSla(s, "2027-01-02")).toThrow(/INVALID_SLA_TRANSITION/);
    expect(() => pauseSla(pauseSla(s, "2027-01-02"), "2027-01-03")).toThrow(/INVALID_SLA_TRANSITION/);
    expect(() => pauseSla(s, "2026-12-01")).toThrow(/precedes/);
    expect(() => newSla("2027-01-01", 0)).toThrow(/INVALID_SLA/);
  });
  it("completion: on-time → met, late → breached, paused-at-completion closes the pause first", () => {
    const s = newSla("2027-01-01", 30); // target 2027-01-31
    expect(completeSla(s, "2027-01-31")).toMatchObject({ status: "met", completedOn: "2027-01-31" });
    expect(completeSla(s, "2027-02-01")).toMatchObject({ status: "breached" });
    const p = pauseSla(s, "2027-01-20");
    const done = completeSla(p, "2027-02-05"); // paused 16d → target 2027-02-16 → on time
    expect(done).toMatchObject({ status: "met", pausedTotalDays: 16, pausedSince: null });
    expect(() => completeSla(done, "2027-02-06")).toThrow(/already/);
    // a sweep-flagged breach (no completedOn) can still be closed and stays a breach
    const swept = { ...newSla("2027-01-01", 30), status: "breached" as const };
    expect(completeSla(swept, "2027-03-01")).toMatchObject({ status: "breached", completedOn: "2027-03-01" });
  });
  it("evaluateSla keeps a closed SLA's recorded outcome regardless of asOf", () => {
    const met = completeSla(newSla("2027-01-01", 30), "2027-01-10");
    expect(evaluateSla(met, "2030-01-01").status).toBe("met");
    const late = completeSla(newSla("2027-01-01", 30), "2027-02-10");
    expect(evaluateSla(late, "2027-02-11")).toMatchObject({ status: "breached", breachedOn: "2027-02-01" });
  });
  it("year-rollover: a case filed 2026-12-31 with 180 days lands 2027-06-29 (leap-free) and elapsed is month/day-aware", () => {
    const s = newSla("2026-12-31", 180);
    expect(slaStoredTarget(s)).toBe("2027-06-29");
    expect(evaluateSla(s, "2027-01-01").elapsedDays).toBe(1);
    expect(evaluateSla(s, "2028-01-01").elapsedDays).toBe(366);
  });
  it("status→action mapping is config-driven", () => {
    expect(slaActionForStatusChange("pending", "disposed", ["appealed"])).toBe("complete");
    expect(slaActionForStatusChange("disposed", "appealed", ["appealed"])).toBe("pause");
    expect(slaActionForStatusChange("appealed", "pending", ["appealed"])).toBe("resume");
    expect(slaActionForStatusChange("pending", "part_heard", ["appealed"])).toBe("none");
    expect(slaActionForStatusChange("pending", "stayed", ["stayed"])).toBe("pause");
    expect(slaActionForStatusChange(null, "filed", [])).toBe("none");
  });
});

describe("reserved orders (§24)", () => {
  it("expected pronouncement = reserved + configured limit", () => {
    expect(computeExpectedPronouncement("2026-12-01", 90)).toBe("2027-03-01");
    expect(computeExpectedPronouncement("2027-11-01", 90)).toBe("2028-01-30");
    expect(() => computeExpectedPronouncement("2027-01-01", 0)).toThrow(/INVALID_RESERVED_LIMIT/);
  });
  it("overdue only strictly after the expected date; closed states are sticky", () => {
    const r = { status: "reserved", expectedPronouncementDate: "2027-03-01" };
    expect(evaluateReserved(r, "2027-03-01")).toMatchObject({ status: "reserved", overdueByDays: 0, daysRemaining: 0 });
    expect(evaluateReserved(r, "2027-03-04")).toMatchObject({ status: "overdue", overdueByDays: 3 });
    expect(evaluateReserved({ ...r, status: "extended" }, "2027-02-01").status).toBe("extended");
    expect(evaluateReserved({ ...r, status: "extended" }, "2027-03-02").status).toBe("overdue");
    expect(evaluateReserved({ ...r, status: "pronounced" }, "2099-01-01").status).toBe("pronounced");
    expect(evaluateReserved({ ...r, status: "cancelled" }, "2099-01-01").status).toBe("cancelled");
  });
  it("state machine + extension rules", () => {
    expect(() => assertReservedTransition("reserved", "extended")).not.toThrow();
    expect(() => assertReservedTransition("overdue", "pronounced")).not.toThrow();
    expect(() => assertReservedTransition("pronounced", "extended")).toThrow(/INVALID_RESERVED_TRANSITION/);
    expect(() => assertValidExtension("2027-03-01", "2027-03-02")).not.toThrow();
    expect(() => assertValidExtension("2027-03-01", "2027-03-01")).toThrow(/INVALID_EXTENSION/);
    expect(() => assertValidExtension("2027-03-01", "2027-02-30")).toThrow(/INVALID_DATE/);
    expect(isReservedOpen("overdue")).toBe(true);
    expect(isReservedOpen("pronounced")).toBe(false);
  });
});

describe("deterministic ids (idempotency)", () => {
  it("are stable and distinct per input", () => {
    expect(deriveClockId(T, C, "appeal_order_date")).toBe(deriveClockId(T, C, "appeal_order_date"));
    expect(deriveClockId(T, C, "appeal_order_date")).not.toBe(deriveClockId(T, C, "review_order_date"));
    expect(deriveCondonationId(T, C, "u1", 10, 0)).not.toBe(deriveCondonationId(T, C, "u1", 10, 1));
    expect(deriveSlaId(T, C, "disposal")).toMatch(/^[0-9a-f-]{36}$/);
    expect(deriveReservedId(T, C, "2027-01-01")).not.toBe(deriveReservedId(T, C, "2027-01-02"));
    expect(deriveLimitationDefectId(T, C, "filing_cause_of_action")).toMatch(/^[0-9a-f-]{36}$/);
  });
});
