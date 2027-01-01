/**
 * working-calendar pure domain + limitation-sla rollover wiring (no DB, no clock).
 * 2027 reference: 2027-01-01 Fri, 01-26 Tue (Republic Day), 01-30 Sat, 01-31 Sun, 02-01 Mon.
 */
import { describe, it, expect } from "vitest";
import {
  isWorkingDay, nextWorkingDay, addWorkingDays, rollToWorkingDay, isHoliday, isVacation, weekdayOf,
  normalizeWeeklyOff, buildEffectiveCalendar, DEFAULT_WEEKLY_OFF_DAYS, deriveHolidayId, deriveVacationId,
  type WorkingCalendar,
} from "../src/modules/working-calendar/domain.js";
import { newClock, computeExpectedPronouncement, computeDueDate } from "../src/modules/limitation-sla/domain.js";

const CAL: WorkingCalendar = {
  weeklyOffDays: [0, 6],
  holidays: [
    { date: "2027-01-26", name: "Republic Day", recurringAnnual: true },
    { date: "2027-08-15", name: "Independence Day", recurringAnnual: true },
    { date: "2027-11-01", name: "Diwali (Lakshmi Puja)", recurringAnnual: false },
  ],
  vacations: [{ startDate: "2027-05-24", endDate: "2027-06-11", name: "Court Summer Vacation" }],
};
const T = "aaaaaaaa-1111-4000-8000-000000000001";
const C1 = "bbbbbbbb-1111-4000-8000-000000000001";
const C2 = "bbbbbbbb-2222-4000-8000-000000000002";

describe("isWorkingDay", () => {
  it("weekday is working; Sat/Sun are not (default weekly-off)", () => {
    expect(weekdayOf("2027-01-01")).toBe(5);
    expect(isWorkingDay("2027-01-01", CAL)).toBe(true);
    expect(isWorkingDay("2027-01-30", CAL)).toBe(false);
    expect(isWorkingDay("2027-01-31", CAL)).toBe(false);
  });
  it("holidays: exact date, and recurring-annual on the same month-day in other years", () => {
    expect(isWorkingDay("2027-01-26", CAL)).toBe(false);
    expect(isHoliday("2030-01-26", CAL)).toBe(true);
    expect(isHoliday("2028-11-01", CAL)).toBe(false); // Diwali entry is not recurring
    expect(isHoliday("2027-11-01", CAL)).toBe(true);
  });
  it("vacation range is inclusive on both ends", () => {
    expect(isVacation("2027-05-24", CAL)).toBe(true);
    expect(isVacation("2027-06-11", CAL)).toBe(true);
    expect(isVacation("2027-05-21", CAL)).toBe(false);
    expect(isVacation("2027-06-12", CAL)).toBe(false);
    expect(isWorkingDay("2027-06-01", CAL)).toBe(false);
  });
  it("weekly-off is configurable, not hardcoded (Fri/Sat weekend; Sunday-only week)", () => {
    const friSat: WorkingCalendar = { ...CAL, weeklyOffDays: [5, 6], holidays: [], vacations: [] };
    expect(isWorkingDay("2027-01-01", friSat)).toBe(false); // Friday off
    expect(isWorkingDay("2027-01-31", friSat)).toBe(true);  // Sunday works
    const sunOnly: WorkingCalendar = { ...CAL, weeklyOffDays: [0], holidays: [], vacations: [] };
    expect(isWorkingDay("2027-01-30", sunOnly)).toBe(true);
  });
  it("rejects malformed dates", () => {
    expect(() => isWorkingDay("2027-02-30", CAL)).toThrow(/INVALID_DATE/);
  });
});

describe("nextWorkingDay", () => {
  it("returns the date itself when it is already a working day", () => {
    expect(nextWorkingDay("2027-01-27", CAL)).toBe("2027-01-27");
  });
  it("Sunday -> Monday", () => expect(nextWorkingDay("2027-01-31", CAL)).toBe("2027-02-01"));
  it("Saturday before a Monday holiday skips the whole run", () => {
    const cal: WorkingCalendar = { ...CAL, holidays: [{ date: "2027-02-01", name: "Vasant Panchami" }] };
    expect(nextWorkingDay("2027-01-30", cal)).toBe("2027-02-02");
  });
  it("rolls THROUGH a vacation to the first day after it", () => {
    expect(nextWorkingDay("2027-05-31", CAL)).toBe("2027-06-14"); // vacation ends Fri 06-11; 12/13 weekend
  });
  it("throws (no infinite loop) on a calendar with no working day at all", () => {
    const dead: WorkingCalendar = { weeklyOffDays: [], holidays: [], vacations: [{ startDate: "2027-01-01", endDate: "2050-01-01" }] };
    expect(() => nextWorkingDay("2027-01-01", dead)).toThrow(/CALENDAR_NO_WORKING_DAY/);
  });
});

describe("addWorkingDays", () => {
  it("0 is the identity; the start day is not counted", () => {
    expect(addWorkingDays("2027-01-29", 0, CAL)).toBe("2027-01-29");
    expect(addWorkingDays("2027-01-22", 1, CAL)).toBe("2027-01-25");
  });
  it("skips weekends and the Republic Day holiday", () => {
    // Fri 01-22 + 5 working days: Mon25, (Tue26 holiday) Wed27, Thu28, Fri29, Mon Feb1
    expect(addWorkingDays("2027-01-22", 5, CAL)).toBe("2027-02-01");
  });
  it("counts backwards for negative n and always lands on a working day", () => {
    expect(addWorkingDays("2027-01-27", -1, CAL)).toBe("2027-01-25");
    expect(isWorkingDay(addWorkingDays("2027-08-16", -1, CAL), CAL)).toBe(true);
    expect(addWorkingDays("2027-08-16", -1, CAL)).toBe("2027-08-13"); // Sun 15 Aug holiday+weekend, Sat 14
  });
  it("rejects a non-integer n", () => expect(() => addWorkingDays("2027-01-01", 1.5, CAL)).toThrow(/INVALID_DAYS/));
});

describe("normalizeWeeklyOff", () => {
  it("dedupes, sorts, and refuses all-7-days-off / out-of-range", () => {
    expect(normalizeWeeklyOff([6, 0, 6])).toEqual([0, 6]);
    expect(() => normalizeWeeklyOff([0, 1, 2, 3, 4, 5, 6])).toThrow(/INVALID_WEEKLY_OFF/);
    expect(() => normalizeWeeklyOff([7])).toThrow(/INVALID_WEEKLY_OFF/);
  });
});

describe("buildEffectiveCalendar — court-specific -> tenant default", () => {
  const hol = (courtId: string | null, d: string) => ({ courtId, holidayDate: d, name: "h", recurringAnnual: false });
  it("nothing configured => null (no calendar => no rollover)", () => {
    expect(buildEffectiveCalendar(C1, [], [], [])).toBeNull();
  });
  it("holidays only => default Sat/Sun weekly-off", () => {
    const c = buildEffectiveCalendar(C1, [], [hol(null, "2027-01-26")], [])!;
    expect(c.weeklyOffDays).toEqual(DEFAULT_WEEKLY_OFF_DAYS);
  });
  it("court config overrides the tenant default; holidays/vacations are the union", () => {
    const c = buildEffectiveCalendar(C1,
      [{ courtId: null, weeklyOffDays: [0, 6], rolloverEnabled: true }, { courtId: C1, weeklyOffDays: [0], rolloverEnabled: true }],
      [hol(null, "2027-01-26"), hol(C1, "2027-03-01"), hol(C2, "2027-04-01")],
      [{ courtId: C1, name: "Winter", startDate: "2027-12-25", endDate: "2027-12-31" }]);
    expect(c!.weeklyOffDays).toEqual([0]);
    expect(c!.holidays.map((h) => h.date).sort()).toEqual(["2027-01-26", "2027-03-01"]); // C2's is excluded
    expect(c!.vacations).toHaveLength(1);
  });
  it("another court falls back to the tenant default config", () => {
    const c = buildEffectiveCalendar(C2,
      [{ courtId: null, weeklyOffDays: [5, 6], rolloverEnabled: true }, { courtId: C1, weeklyOffDays: [0], rolloverEnabled: true }], [], [])!;
    expect(c.weeklyOffDays).toEqual([5, 6]);
  });
  it("rolloverEnabled=false on the resolved config switches rollover off", () => {
    expect(buildEffectiveCalendar(C1, [{ courtId: C1, weeklyOffDays: [0, 6], rolloverEnabled: false }], [hol(null, "2027-01-26")], [])).toBeNull();
  });
  it("a null court id only sees the tenant-default rows", () => {
    const c = buildEffectiveCalendar(null, [], [hol(null, "2027-01-26"), hol(C1, "2027-03-01")], [])!;
    expect(c.holidays).toHaveLength(1);
  });
});

describe("ids are deterministic and scope-sensitive", () => {
  it("same input => same id; different court/date/name => different", () => {
    expect(deriveHolidayId(T, C1, "2027-01-26", "Republic Day")).toBe(deriveHolidayId(T, C1, "2027-01-26", "  republic day "));
    expect(deriveHolidayId(T, C1, "2027-01-26", "Republic Day")).not.toBe(deriveHolidayId(T, null, "2027-01-26", "Republic Day"));
    expect(deriveVacationId(T, C1, "2027-05-24", "Summer")).not.toBe(deriveVacationId(T, C1, "2027-05-24", "Winter"));
  });
});

describe("limitation-sla wiring: newClock / computeExpectedPronouncement", () => {
  it("NO calendar => identical to the raw calendar-day computation (Wave-1 behaviour preserved)", () => {
    const c = newClock("2027-01-01", 30);
    expect(c).toMatchObject({ dueDate: "2027-01-31", originalDueDate: "2027-01-31", rawDueDate: "2027-01-31" });
    expect(newClock("2027-01-01", 30, null).dueDate).toBe("2027-01-31");
    expect(computeExpectedPronouncement("2026-12-01", 45)).toBe("2027-01-15");
  });
  it("calendar: a due date on a Sunday rolls to Monday; raw date is retained", () => {
    const c = newClock("2027-01-01", 30, CAL);
    expect(c.rawDueDate).toBe("2027-01-31");
    expect(c.dueDate).toBe("2027-02-01");
    expect(c.originalDueDate).toBe("2027-02-01"); // the rolled date is the base a condonation extends
  });
  it("calendar: a working-day due date is untouched", () => {
    expect(newClock("2027-01-01", 28, CAL).dueDate).toBe("2027-01-29");
  });
  it("calendar: due date inside the summer vacation rolls past it", () => {
    expect(newClock("2027-05-01", 30, CAL)).toMatchObject({ rawDueDate: "2027-05-31", dueDate: "2027-06-14" });
  });
  it("reserved-order expected date rolls the same way (Republic Day, Tue 2027-01-26)", () => {
    expect(computeDueDate("2026-12-12", 45)).toBe("2027-01-26");
    expect(computeExpectedPronouncement("2026-12-12", 45, CAL)).toBe("2027-01-27");
  });
  it("rollToWorkingDay is the identity without a calendar", () => {
    expect(rollToWorkingDay("2027-01-31", null)).toBe("2027-01-31");
    expect(rollToWorkingDay("2027-01-31", undefined)).toBe("2027-01-31");
    expect(rollToWorkingDay("2027-01-31", CAL)).toBe("2027-02-01");
  });
});
