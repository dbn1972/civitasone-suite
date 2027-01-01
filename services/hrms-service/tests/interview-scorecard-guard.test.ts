/** D3 pure guard for PATCH /interviews/:id/scorecard: panel-only, not-before-start, immutable. */
import { describe, it, expect } from "vitest";
import { checkScorecardSubmission, type ScorecardTarget } from "../src/modules/recruitment/interview-scorecard-guard.js";

const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const OUTSIDER = "aaaaaaaa-0000-4000-8000-000000000002";
const NOW = Date.parse("2027-01-10T10:00:00Z");
const iv = (over: Partial<ScorecardTarget> = {}): ScorecardTarget =>
  ({ panelMembers: [P1], scheduledDate: "2027-01-10", scheduledTime: "09:00", status: "scheduled", scorecard: null, ...over });

describe("checkScorecardSubmission (D3)", () => {
  it("accepts a panel member after the start time on a not-yet-scored interview", () => {
    expect(checkScorecardSubmission(iv(), P1, NOW)).toBeNull();
  });
  it("(a) refuses a non-panel user with 403 NOT_A_PANELIST, even when nothing else is wrong", () => {
    expect(checkScorecardSubmission(iv(), OUTSIDER, NOW)).toMatchObject({ status: 403, code: "NOT_A_PANELIST" });
    expect(checkScorecardSubmission(iv({ panelMembers: [] }), P1, NOW)?.status).toBe(403);
  });
  it("(a) reads object-shaped panel members too", () => {
    expect(checkScorecardSubmission(iv({ panelMembers: [{ userId: P1 }] }), P1, NOW)).toBeNull();
  });
  it("(b) refuses a future interview with 422", () => {
    expect(checkScorecardSubmission(iv({ scheduledTime: "11:00" }), P1, NOW)).toMatchObject({ status: 422, code: "INTERVIEW_NOT_STARTED" });
    expect(checkScorecardSubmission(iv({ scheduledDate: "2027-01-11" }), P1, NOW)?.status).toBe(422);
  });
  it("(c) refuses re-submission on a completed/scored interview with 409", () => {
    expect(checkScorecardSubmission(iv({ status: "completed", scorecard: { rating: 3 } }), P1, NOW)).toMatchObject({ status: 409, code: "SCORECARD_ALREADY_SUBMITTED" });
    expect(checkScorecardSubmission(iv({ scorecard: { rating: 3 } }), P1, NOW)?.status).toBe(409);
  });
});
