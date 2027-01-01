/** D3 wiring: PATCH /interviews/:id/scorecard refuses non-panel (403), future (422) and repeat (409) submissions. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import Fastify from "fastify";

const TENANT = "aaaaaaaa-0d03-4000-8000-000000000001";
const PANELIST = "aaaaaaaa-0d03-4000-8000-0000000000a1";
const OUTSIDER = "aaaaaaaa-0d03-4000-8000-0000000000a2";
const IV = "bbbbbbbb-0d03-4000-8000-000000000001";

const H = vi.hoisted(() => ({ actor: "" as string, publish: vi.fn(), findInterview: vi.fn() }));

vi.mock("../src/shared/context.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  resolveContext: () => ({ tenantId: TENANT, actorId: H.actor, roles: ["hr_admin"], correlationId: "c" }),
}));
vi.mock("../src/shared/f3-publish.js", () => ({ publishF3Write: (...a: unknown[]) => H.publish(...a) }));
vi.mock("../src/modules/recruitment/dept-scope.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  resolveDeptScope: async () => ({ tenantWide: true, departmentId: null }),
}));
vi.mock("../src/modules/recruitment/repo.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  findInterviewById: (...a: unknown[]) => H.findInterview(...a),
}));

import { interviewRoutes } from "../src/modules/recruitment/interview-routes.js";

const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
const interview = (over = {}) => ({
  id: IV, tenantId: TENANT, jobOpeningId: "cccccccc-0d03-4000-8000-000000000001", panelMembers: [PANELIST],
  scheduledDate: day(-1), scheduledTime: "09:00", status: "scheduled", scorecard: null, ...over,
});
const payload = { rating: 4, recommendation: "hire" };

async function patch() {
  const a = Fastify();
  a.register(interviewRoutes);
  await a.ready();
  const r = await a.inject({ method: "PATCH", url: `/v1/hrms/interviews/${IV}/scorecard`, payload });
  await a.close();
  return r;
}

beforeEach(() => {
  vi.clearAllMocks();
  H.actor = PANELIST;
  H.publish.mockResolvedValue({ status: "accepted" });
  H.findInterview.mockResolvedValue(interview());
});

describe("PATCH /interviews/:id/scorecard (D3)", () => {
  it("lets a panel member submit after the interview time (200)", async () => {
    const r = await patch();
    expect(r.statusCode).toBe(200);
    expect(H.publish).toHaveBeenCalledOnce();
  });
  it("(a) refuses a user who is not on the panel (403) and publishes nothing", async () => {
    H.actor = OUTSIDER;
    const r = await patch();
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("NOT_A_PANELIST");
    expect(H.publish).not.toHaveBeenCalled();
  });
  it("(b) refuses a scorecard for a future interview (422)", async () => {
    H.findInterview.mockResolvedValue(interview({ scheduledDate: day(2) }));
    const r = await patch();
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe("INTERVIEW_NOT_STARTED");
    expect(H.publish).not.toHaveBeenCalled();
  });
  it("(c) refuses to overwrite a submitted scorecard (409)", async () => {
    H.findInterview.mockResolvedValue(interview({ status: "completed", scorecard: { rating: 2 } }));
    const r = await patch();
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("SCORECARD_ALREADY_SUBMITTED");
    expect(H.publish).not.toHaveBeenCalled();
  });
});
