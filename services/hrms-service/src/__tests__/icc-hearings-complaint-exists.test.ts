/**
 * UAT HRMS-core: POST/GET /v1/hrms/icc/complaints/:id/hearings on a non-existent
 * complaint used to answer 201 (creating an orphan hearing) / 200 []. Both now
 * 404 COMPLAINT_NOT_FOUND; icc_member-only authz is unchanged and a hearing on a
 * real complaint is still recorded + audited. Route-level test (DB mocked).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { signToken } from "@civitasone/auth";

const { state, auditMock } = vi.hoisted(() => ({
  state: { complaintExists: true },
  auditMock: vi.fn(async () => undefined),
}));

vi.mock("../shared/db.js", () => ({
  // select().from().where().limit() chain -> complaint lookup; where() alone awaited -> hearings list
  scopedRead: async (fn: (tx: any) => Promise<unknown>) => fn({
    select: () => ({ from: (t: any) => ({ where: () => {
      const rows = t?.__hearings ? [] : state.complaintExists ? [{ id: "c" }] : [];
      return Object.assign(Promise.resolve(rows), { limit: async () => rows });
    } }) }),
  }),
  db: { transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}) },
}));
vi.mock("../shared/audit-log.js", () => ({ auditLog: auditMock }));
vi.mock("../modules/disciplinary/schema.js", () => ({
  hrmsIccComplaints: { id: "id", tenantId: "tenantId" },
  hrmsIccHearings: { __hearings: true, tenantId: "tenantId", complaintId: "complaintId" },
}));
vi.mock("../modules/disciplinary/f3-consumer.js", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  publishF3Write: vi.fn(async () => undefined),
}));

import { iccRoutes } from "../modules/disciplinary/icc-routes.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "f0170000-0000-4000-8000-0000000000a1";
const COMPLAINT = "f0170000-0000-4000-8000-0000000000d1";
const tok = (roles: string[]) =>
  ({ authorization: `Bearer ${signToken({ sub: "f0170000-0000-4000-8000-0000000000b1", tid: TENANT, roles, sid: "s-icc-404" }, SECRET)}` });
const hearing = { hearingDate: "2026-12-10", notes: "Respondent statement recorded.", finding: "pending" };

let app: FastifyInstance;
beforeAll(async () => { app = Fastify(); await app.register(iccRoutes); await app.ready(); });
afterAll(async () => { await app.close(); });
beforeEach(() => { state.complaintExists = true; auditMock.mockClear(); });

describe("ICC hearings require an existing complaint", () => {
  it("POST on a non-existent complaint -> 404 COMPLAINT_NOT_FOUND, nothing audited/created", async () => {
    state.complaintExists = false;
    const res = await app.inject({ method: "POST", url: `/v1/hrms/icc/complaints/${COMPLAINT}/hearings`, headers: tok(["icc_member"]), payload: hearing });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("COMPLAINT_NOT_FOUND");
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("GET on a non-existent complaint -> 404 COMPLAINT_NOT_FOUND (not 200 [])", async () => {
    state.complaintExists = false;
    const res = await app.inject({ method: "GET", url: `/v1/hrms/icc/complaints/${COMPLAINT}/hearings`, headers: tok(["icc_member"]) });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("COMPLAINT_NOT_FOUND");
  });

  it("POST on an existing complaint still 201s and is audited", async () => {
    const res = await app.inject({ method: "POST", url: `/v1/hrms/icc/complaints/${COMPLAINT}/hearings`, headers: tok(["icc_member"]), payload: hearing });
    expect(res.statusCode).toBe(201);
    expect(res.json().complaintId).toBe(COMPLAINT);
    expect(auditMock).toHaveBeenCalledOnce();
  });

  it("GET on an existing complaint still 200s and is audited", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/hrms/icc/complaints/${COMPLAINT}/hearings`, headers: tok(["icc_member"]) });
    expect(res.statusCode).toBe(200);
    expect(auditMock).toHaveBeenCalledOnce();
  });

  it("authz unchanged: hr_admin (not icc_member) is still 403 before any lookup", async () => {
    const res = await app.inject({ method: "POST", url: `/v1/hrms/icc/complaints/${COMPLAINT}/hearings`, headers: tok(["hr_admin"]), payload: hearing });
    expect(res.statusCode).toBe(403);
  });
});
