import { describe, expect, it } from "vitest";
import { EMPTY_SCREEN, validateMeeting, validateOrder, validateScreen } from "./dpcSchema";

const F = "11111111-1111-4111-8111-111111111111";
const T = "22222222-2222-4222-8222-222222222222";

describe("validateScreen", () => {
  const ok = { ...EMPTY_SCREEN, vacancyYear: "2026-27", feederDesignationId: F, targetDesignationId: T, vacancies: "4" };
  it("accepts valid input with the service defaults (3 yrs, grade 7, 5 APAR years)", () => {
    const r = validateScreen(ok);
    expect(r).toMatchObject({ ok: true, data: { vacancyYear: "2026-27", vacancies: 4, minQualifyingYears: 3, aparBenchmarkGrade: 7, aparYears: 5 } });
  });
  it("rejects the same feeder and target grade", () => {
    expect(validateScreen({ ...ok, targetDesignationId: F })).toMatchObject({ ok: false, errors: { targetDesignationId: expect.stringMatching(/differ/i) } });
  });
  it("checks the vacancy year, vacancies range and APAR bounds", () => {
    expect(validateScreen({ ...ok, vacancyYear: "2026" })).toMatchObject({ ok: false, errors: { vacancyYear: expect.any(String) } });
    expect(validateScreen({ ...ok, vacancies: "0" })).toMatchObject({ ok: false, errors: { vacancies: expect.any(String) } });
    expect(validateScreen({ ...ok, vacancies: "501" })).toMatchObject({ ok: false, errors: { vacancies: expect.any(String) } });
    expect(validateScreen({ ...ok, aparBenchmarkGrade: "11" })).toMatchObject({ ok: false, errors: { aparBenchmarkGrade: expect.any(String) } });
    expect(validateScreen({ ...ok, aparYears: "11" })).toMatchObject({ ok: false, errors: { aparYears: expect.any(String) } });
  });
});

describe("validateMeeting / validateOrder", () => {
  const meeting = { meetingDate: "2026-05-01", venue: "", chairperson: "Secretary", members: "A Kumar\nB Rao", minutes: "Panel considered all eligible officers." };
  it("splits members one per line and drops an empty venue", () => {
    expect(validateMeeting(meeting)).toMatchObject({ ok: true, data: { members: ["A Kumar", "B Rao"] } });
    const r = validateMeeting(meeting);
    expect(r.ok && "venue" in r.data).toBe(false);
  });
  it("needs minutes of 10 characters, a member and at most 20 members", () => {
    expect(validateMeeting({ ...meeting, minutes: "short" })).toMatchObject({ ok: false, errors: { minutes: expect.any(String) } });
    expect(validateMeeting({ ...meeting, members: "" })).toMatchObject({ ok: false, errors: { members: expect.any(String) } });
    expect(validateMeeting({ ...meeting, members: Array.from({ length: 21 }, (_, i) => `Member ${i}`).join("\n") })).toMatchObject({ ok: false, errors: { members: expect.any(String) } });
  });
  it("validates the order reference length and date", () => {
    expect(validateOrder({ orderRef: "ab", effectiveDate: "2026-07-01" })).toMatchObject({ ok: false, errors: { orderRef: expect.any(String) } });
    expect(validateOrder({ orderRef: "PROM/2026/01", effectiveDate: "" })).toMatchObject({ ok: false, errors: { effectiveDate: expect.any(String) } });
    expect(validateOrder({ orderRef: "PROM/2026/01", effectiveDate: "2026-07-01" }).ok).toBe(true);
  });
});
