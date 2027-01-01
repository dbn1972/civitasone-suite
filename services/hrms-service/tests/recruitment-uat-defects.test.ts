/**
 * Recruitment UAT defect fixes (S1/D7, S2, S3/S5, S4, S7/D5, D4, S8/D9) -- route + domain wiring with the
 * repositories mocked (department scoping / approver visibility / publish consumer live in
 * requisition-route.test.ts; the real-Postgres join for D4 is covered by the migration's back-fill).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import Fastify from "fastify";

const TENANT = "aaaaaaaa-0274-4000-8000-000000000001";
const ACTOR = "aaaaaaaa-0274-4000-8000-0000000000a1";
const OPENING = "bbbbbbbb-0274-4000-8000-000000000001";
const OTHER_OPENING = "bbbbbbbb-0274-4000-8000-000000000002";
const APP = "cccccccc-0274-4000-8000-000000000001";
const INTERVIEWER = "dddddddd-0274-4000-8000-000000000001";

const H = vi.hoisted(() => ({
  roles: ["hr_admin"] as string[],
  publishF3: vi.fn(),
  findOpeningById: vi.fn(),
  findOpeningByTenant: vi.fn(),
  findAppById: vi.fn(),
  findRefNo: vi.fn(),
  knownInterviewers: vi.fn(),
  overlaps: vi.fn(),
  listInterviews: vi.fn(),
  countInterviews: vi.fn(),
  searchApps: vi.fn(),
  screeningFindApp: vi.fn(),
  offerFindApp: vi.fn(),
  offerMaxVersion: vi.fn(),
  createApplication: vi.fn(),
  eligFindVacancy: vi.fn(),
  listOpenings: vi.fn(),
  countOpenings: vi.fn(),
}));

vi.mock("../src/shared/context.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  resolveContext: () => ({ tenantId: TENANT, actorId: ACTOR, roles: H.roles, correlationId: "corr-1" }),
}));
vi.mock("../src/shared/f3-publish.js", () => ({ publishF3Write: (...a: unknown[]) => H.publishF3(...a) }));
vi.mock("../src/modules/recruitment/dept-scope.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  resolveDeptScope: async () => ({ tenantWide: true, departmentId: null }),
}));
vi.mock("../src/modules/recruitment/edition-policy-repo.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  resolvePolicy: async () => ({ requisitionRequired: false }),
}));
vi.mock("../src/modules/recruitment/repo.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  findJobOpeningById: (...a: unknown[]) => H.findOpeningById(...a),
  findJobOpeningByTenant: (...a: unknown[]) => H.findOpeningByTenant(...a),
  findApplicationById: (...a: unknown[]) => H.findAppById(...a),
  findJobOpeningByRefNo: (...a: unknown[]) => H.findRefNo(...a),
  findKnownInterviewerIds: (...a: unknown[]) => H.knownInterviewers(...a),
  findOverlappingInterviews: (...a: unknown[]) => H.overlaps(...a),
  listInterviews: (...a: unknown[]) => H.listInterviews(...a),
  countInterviews: (...a: unknown[]) => H.countInterviews(...a),
  countJobOpeningsByTenant: (...a: unknown[]) => H.countOpenings(...a),
}));
vi.mock("../src/modules/recruitment/queries.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  listJobOpenings: (...a: unknown[]) => H.listOpenings(...a),
}));
vi.mock("../src/modules/recruitment/screening-repo.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  searchApplicationsForVacancy: (...a: unknown[]) => H.searchApps(...a),
  findApplication: (...a: unknown[]) => H.screeningFindApp(...a),
}));
vi.mock("../src/modules/recruitment/offer-repo.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  findApplication: (...a: unknown[]) => H.offerFindApp(...a),
  maxOfferVersion: (...a: unknown[]) => H.offerMaxVersion(...a),
  // D2: the offer route is gated on a published selection list; these suites are not about that gate.
  findSelectionStandings: async () => [{ category: "selected", listStatus: "published", validityUntil: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10) }],
}));
vi.mock("../src/modules/recruitment/commands.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  createApplication: (...a: unknown[]) => H.createApplication(...a),
}));
vi.mock("../src/modules/recruitment/eligibility-repo.js", async (io) => ({
  ...(await io<Record<string, unknown>>()),
  findVacancy: (...a: unknown[]) => H.eligFindVacancy(...a),
}));

import { recruitmentRoutes } from "../src/modules/recruitment/routes.js";
import { interviewRoutes } from "../src/modules/recruitment/interview-routes.js";
import { offerRoutes } from "../src/modules/recruitment/offer-routes.js";
import { screeningRoutes } from "../src/modules/recruitment/screening-routes.js";
import { eligibilityRoutes } from "../src/modules/recruitment/eligibility-routes.js";
import { isApplicationOpen, applicationClosedReason, addDaysIso } from "../src/modules/recruitment/job-publication.js";
import { createJobOpeningBody, joiningDateSchema, postingWindowError } from "../src/modules/recruitment/validators.js";
import { isTerminalApplication } from "../src/modules/recruitment/screening.js";

const NOW = Date.parse("2026-12-25T06:00:00Z"); // 11:30 IST on 2026-12-25

function opening(over: Record<string, unknown> = {}) {
  return { id: OPENING, tenantId: TENANT, status: "open", isPublished: true, applicationDeadline: null, closesAt: null, departmentId: "eeeeeeee-0274-4000-8000-000000000001", eligibility: {}, ...over };
}
function application(over: Record<string, unknown> = {}) {
  return { id: APP, tenantId: TENANT, jobOpeningId: OPENING, stage: "applied", status: "active", screeningDecision: "pending", shortlistFrozen: false, version: 1, ...over };
}
async function app(register: (a: ReturnType<typeof Fastify>) => void) {
  const a = Fastify();
  register(a);
  await a.ready();
  return a;
}
const futureIso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  H.roles = ["hr_admin"];
  H.publishF3.mockResolvedValue({ status: "accepted" });
  H.findOpeningById.mockResolvedValue(opening());
  H.findOpeningByTenant.mockResolvedValue(opening());
  H.findAppById.mockResolvedValue(application());
  H.findRefNo.mockResolvedValue(null);
  H.knownInterviewers.mockImplementation(async (_t: string, ids: string[]) => new Set(ids));
  H.overlaps.mockResolvedValue([]);
  H.listInterviews.mockResolvedValue([]);
  H.countInterviews.mockResolvedValue(0);
  H.createApplication.mockResolvedValue({ id: APP, status: "accepted", correlationId: "corr-1" });
  H.offerFindApp.mockResolvedValue(application({ screeningDecision: "shortlisted", stage: "shortlisted" }));
  H.offerMaxVersion.mockResolvedValue(0);
  H.screeningFindApp.mockResolvedValue(application());
});

describe("S1/D7 deadline domain: closesAt is enforced (end of the closing day, IST)", () => {
  it("an opening with only closesAt (no precise deadline) closes after that IST day", () => {
    const v = { status: "open", isPublished: true, closesAt: "2026-12-24" };
    expect(isApplicationOpen(v, NOW)).toBe(false);
    expect(applicationClosedReason(v, NOW)).toMatch(/deadline has passed/);
    expect(isApplicationOpen({ ...v, closesAt: "2026-12-25" }, NOW)).toBe(true); // closes at the END of the day
    expect(isApplicationOpen({ ...v, closesAt: "2026-12-26" }, NOW)).toBe(true);
    expect(isApplicationOpen({ ...v, closesAt: new Date("2026-12-24T00:00:00Z") }, NOW)).toBe(false);
  });
  it("the precise applicationDeadline (extension) wins over closesAt", () => {
    const v = { status: "open", isPublished: true, closesAt: "2026-12-01", applicationDeadline: "2026-12-31T00:00:00Z" };
    expect(isApplicationOpen(v, NOW)).toBe(true);
  });
  it("addDaysIso", () => { expect(addDaysIso("2026-12-25", 30)).toBe("2027-01-24"); });
});

describe("S1/D7 opening creation window", () => {
  const base = { refNo: "REC/2027/001", title: "Section Officer", departmentId: "eeeeeeee-0274-4000-8000-000000000001" };
  it("rejects a past closesAt and closesAt before postedAt", () => {
    expect(createJobOpeningBody.safeParse({ ...base, closesAt: "2020-01-01" }).success).toBe(false);
    expect(createJobOpeningBody.safeParse({ ...base, postedAt: "2099-06-10", closesAt: "2099-06-01" }).success).toBe(false);
    expect(createJobOpeningBody.safeParse({ ...base, closesAt: "2099-02-31" }).success).toBe(false); // impossible date
  });
  it("accepts a sane window", () => {
    expect(createJobOpeningBody.safeParse({ ...base, postedAt: "2099-06-01", closesAt: "2099-06-30" }).success).toBe(true);
    expect(createJobOpeningBody.safeParse({ ...base }).success).toBe(true);
    expect(postingWindowError(undefined, "2026-12-25", NOW)).toBeNull(); // closing today is allowed
    expect(postingWindowError(undefined, "2026-12-24", NOW)?.path).toBe("closesAt");
  });
  it("POST /job-openings answers 400 VALIDATION_FAILED for a past closesAt", async () => {
    const a = await app((x) => x.register(recruitmentRoutes));
    const res = await a.inject({ method: "POST", url: "/v1/hrms/job-openings", payload: { ...base, closesAt: "2020-01-01" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().fieldErrors[0]).toMatchObject({ field: "closesAt" });
    await a.close();
  });
});

describe("S1/D7 apply guards (both apply routes)", () => {
  const body = { jobOpeningId: OPENING, applicantName: "Asha Verma", email: "asha.verma@example.com" };
  it("POST /applications refuses a past-closesAt opening and a cancelled one (409), accepts a live one", async () => {
    const a = await app((x) => x.register(recruitmentRoutes));
    H.findOpeningById.mockResolvedValue(opening({ closesAt: "2020-01-01" }));
    let res = await a.inject({ method: "POST", url: "/v1/hrms/applications", payload: body });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("VACANCY_CLOSED");
    H.findOpeningById.mockResolvedValue(opening({ status: "cancelled" }));
    res = await a.inject({ method: "POST", url: "/v1/hrms/applications", payload: body });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toMatch(/cancelled/);
    H.findOpeningById.mockResolvedValue(opening({ closesAt: "2099-12-31" }));
    res = await a.inject({ method: "POST", url: "/v1/hrms/applications", payload: body });
    expect(res.statusCode).toBe(202);
    await a.close();
  });
  it("POST /job-openings/:id/applications refuses a past-closesAt opening and a cancelled one (409)", async () => {
    const a = await app((x) => x.register(eligibilityRoutes));
    for (const over of [{ closesAt: "2020-01-01" }, { status: "cancelled" }]) {
      H.eligFindVacancy.mockResolvedValue(opening(over));
      const res = await a.inject({ method: "POST", url: `/v1/hrms/job-openings/${OPENING}/applications`, payload: { applicantName: "Asha Verma", email: "asha.verma@example.com" } });
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe("VACANCY_CLOSED");
    }
    await a.close();
  });
});

describe("S2 / S3 / S5 interview scheduling sanity", () => {
  const when = () => futureIso(3);
  const payload = (over: Record<string, unknown> = {}) => ({ jobOpeningId: OPENING, applicationId: APP, interviewerIds: [INTERVIEWER], scheduledAt: when(), ...over });
  const post = async (over: Record<string, unknown> = {}) => {
    const a = await app((x) => x.register(interviewRoutes));
    const res = await a.inject({ method: "POST", url: "/v1/hrms/interviews", payload: payload(over) });
    await a.close();
    return res;
  };
  it("schedules a valid interview (201) and publishes it", async () => {
    const res = await post();
    expect(res.statusCode).toBe(201);
    expect(H.publishF3).toHaveBeenCalledOnce();
  });
  it("404 for an application that does not exist (no orphan row)", async () => {
    H.findAppById.mockResolvedValue(null);
    const res = await post();
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("APPLICATION_NOT_FOUND");
    expect(H.publishF3).not.toHaveBeenCalled();
  });
  it("404 for an opening that does not exist", async () => {
    H.findOpeningByTenant.mockResolvedValue(null);
    const res = await post();
    expect(res.statusCode).toBe(404);
    expect(H.publishF3).not.toHaveBeenCalled();
  });
  it("422 for an interviewer that is not a known person in the tenant", async () => {
    H.knownInterviewers.mockResolvedValue(new Set());
    const res = await post();
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("INTERVIEWER_NOT_FOUND");
    expect(H.publishF3).not.toHaveBeenCalled();
  });
  it("422 when the application belongs to a different opening (S3)", async () => {
    H.findAppById.mockResolvedValue(application({ jobOpeningId: OTHER_OPENING }));
    const res = await post();
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("APPLICATION_OPENING_MISMATCH");
    expect(H.publishF3).not.toHaveBeenCalled();
  });
  it("422 for a past-dated interview (S5)", async () => {
    const res = await post({ scheduledAt: "2020-01-01T10:00:00Z" });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("INTERVIEW_IN_PAST");
    expect(H.publishF3).not.toHaveBeenCalled();
  });
});

describe("S8 list filters are honoured", () => {
  it("GET /interviews passes status/date/range/offset to the repo and returns total", async () => {
    H.countInterviews.mockResolvedValue(7);
    const a = await app((x) => x.register(interviewRoutes));
    const res = await a.inject({ method: "GET", url: `/v1/hrms/interviews?status=scheduled&date=2027-01-05&from=2027-01-01&to=2027-01-31&limit=2&offset=4` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ total: 7, limit: 2, offset: 4 });
    const [, filters, limit, offset] = H.listInterviews.mock.calls[0]!;
    expect(filters).toMatchObject({ status: "scheduled", date: "2027-01-05", from: "2027-01-01", to: "2027-01-31" });
    expect([limit, offset]).toEqual([2, 4]);
    await a.close();
  });
  it("GET /job-openings passes status + offset and exposes the total in x-total-count", async () => {
    H.listOpenings.mockResolvedValue([]);
    H.countOpenings.mockResolvedValue(12);
    const a = await app((x) => x.register(recruitmentRoutes));
    const res = await a.inject({ method: "GET", url: "/v1/hrms/job-openings?status=closed&limit=5&offset=10" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-total-count"]).toBe("12");
    expect(H.listOpenings.mock.calls[0]).toEqual([TENANT, 5, undefined, { status: "closed", offset: 10 }]);
    await a.close();
  });
  it("GET /job-openings/:id/applications honours stage / q / limit / offset and returns the filtered total", async () => {
    H.searchApps.mockResolvedValue({ rows: [], total: 33 });
    const a = await app((x) => x.register(recruitmentRoutes));
    const res = await a.inject({ method: "GET", url: `/v1/hrms/job-openings/${OPENING}/applications?stage=shortlisted&q=verma&limit=10&offset=20` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ total: 33, limit: 10, offset: 20 });
    expect(H.searchApps).toHaveBeenCalledWith(TENANT, OPENING, { stage: "shortlisted", q: "verma", limit: 10, offset: 20 });
    await a.close();
  });
});

describe("S4 withdrawn / rejected applications cannot be shortlisted or offered", () => {
  it("isTerminalApplication", () => {
    expect(isTerminalApplication({ stage: "applied", status: "withdrawn" })).toBe(true);
    expect(isTerminalApplication({ stage: "rejected", status: "active" })).toBe(true);
    expect(isTerminalApplication({ stage: "shortlisted", status: "active" })).toBe(false);
  });
  it("screening-decision 'shortlisted' on a withdrawn / rejected application is 409", async () => {
    const a = await app((x) => x.register(screeningRoutes));
    for (const over of [{ status: "withdrawn" }, { stage: "rejected" }]) {
      H.screeningFindApp.mockResolvedValue(application(over));
      const res = await a.inject({ method: "POST", url: `/v1/hrms/applications/${APP}/screening-decision`, payload: { decision: "shortlisted" } });
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe("APPLICATION_NOT_ACTIVE");
    }
    await a.close();
  });
  it("an offer on a withdrawn or rejected application is 409 even when it was previously shortlisted", async () => {
    const a = await app((x) => x.register(offerRoutes));
    for (const over of [{ status: "withdrawn" }, { stage: "rejected", status: "rejected" }]) {
      H.offerFindApp.mockResolvedValue(application({ screeningDecision: "shortlisted", ...over }));
      const res = await a.inject({ method: "POST", url: `/v1/hrms/applications/${APP}/offers`, payload: { basicMinor: 5000000 } });
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe("APPLICATION_NOT_ACTIVE");
    }
    expect(H.publishF3).not.toHaveBeenCalled();
    await a.close();
  });
});

describe("S7/D5 offer validation", () => {
  const post = async (payload: Record<string, unknown>) => {
    const a = await app((x) => x.register(offerRoutes));
    const res = await a.inject({ method: "POST", url: `/v1/hrms/applications/${APP}/offers`, payload });
    await a.close();
    return res;
  };
  it("an empty body no longer creates a zero-CTC draft (400)", async () => {
    const res = await post({});
    expect(res.statusCode).toBe(400);
    expect(res.json().fieldErrors.map((f: { field: string }) => f.field)).toContain("basicMinor");
    expect(H.publishF3).not.toHaveBeenCalled();
  });
  it("a zero basic is refused", async () => {
    expect((await post({ basicMinor: 0 })).statusCode).toBe(400);
  });
  it("an impossible joining date (2027-02-31) and a past one (2020-01-01) are refused", async () => {
    expect((await post({ basicMinor: 5000000, joiningDate: "2027-02-31" })).statusCode).toBe(400);
    expect((await post({ basicMinor: 5000000, joiningDate: "2020-01-01" })).statusCode).toBe(400);
    expect(H.publishF3).not.toHaveBeenCalled();
  });
  it("a positive basic with a future real joining date creates the draft (201)", async () => {
    const res = await post({ basicMinor: 5000000, joiningDate: "2099-04-01" });
    expect(res.statusCode).toBe(201);
    expect(res.json().grossCtcMinor).toBe("5000000");
    expect(H.publishF3).toHaveBeenCalledOnce();
  });
  it("joiningDateSchema accepts today (IST) and later only", () => {
    expect(joiningDateSchema.safeParse("2099-04-01").success).toBe(true);
    expect(joiningDateSchema.safeParse("2099-13-01").success).toBe(false);
    expect(joiningDateSchema.safeParse("2020-01-01").success).toBe(false);
  });
});
