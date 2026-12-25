/**
 * UAT 12-service-career HIGH: PATCH /v1/hrms/employees/:id/separate with a
 * FUTURE effectiveDate used to flip the employee to 'separated' immediately.
 * Pending separation is not modelled, so a future date is rejected (422) and
 * nothing is published (employee stays in service); today/past is accepted.
 * Route-level test: repo + command publisher are mocked (no DB needed).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { signToken } from "@civitasone/auth";

vi.mock("../modules/employee/repo.js", async (orig) => ({
  ...(await orig<typeof import("../modules/employee/repo.js")>()),
  findById: vi.fn(async () => ({ id: "e1", status: "confirmed" })),
}));
vi.mock("../modules/employee/commands.js", async (orig) => ({
  ...(await orig<typeof import("../modules/employee/commands.js")>()),
  separateEmployee: vi.fn(async () => ({ id: "e1", status: "accepted", correlationId: "c" })),
}));

import { employeeRoutes } from "../modules/employee/routes.js";
import * as commands from "../modules/employee/commands.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "f0150000-0000-4000-8000-0000000000a1";
const EMP = "f0150000-0000-4000-8000-0000000000e1";
const hr = { authorization: `Bearer ${signToken({ sub: "f0150000-0000-4000-8000-00000000a0a0", tid: TENANT, roles: ["hr_admin"], sid: "s-sepfut" }, SECRET)}` };
const iso = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

let app: FastifyInstance;
beforeAll(async () => { app = Fastify(); await app.register(employeeRoutes); await app.ready(); });
afterAll(async () => { await app.close(); });
beforeEach(() => { vi.mocked(commands.separateEmployee).mockClear(); });

const sep = (effectiveDate: string) =>
  app.inject({ method: "PATCH", url: `/v1/hrms/employees/${EMP}/separate`, headers: hr,
    payload: { separationType: "retirement", effectiveDate } });

describe("PATCH /v1/hrms/employees/:id/separate effective-date gate", () => {
  it("rejects a future-dated separation (422) and publishes nothing", async () => {
    const res = await sep(iso(120));
    expect(res.statusCode).toBe(422);
    expect(JSON.stringify(res.json())).toContain("SEPARATION_DATE_IN_FUTURE");
    expect(commands.separateEmployee).not.toHaveBeenCalled();
  });

  it("accepts a past-dated separation (202) and publishes it", async () => {
    const res = await sep(iso(-1));
    expect(res.statusCode).toBe(202);
    expect(commands.separateEmployee).toHaveBeenCalledOnce();
  });

  it("accepts a separation effective today (202)", async () => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    expect((await sep(today)).statusCode).toBe(202);
  });
});

describe("PATCH /v1/hrms/employees/:id/separate lastWorkingDate gate (N1)", () => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const sepLwd = (effectiveDate: string, lastWorkingDate: string) =>
    app.inject({ method: "PATCH", url: `/v1/hrms/employees/${EMP}/separate`, headers: hr,
      payload: { separationType: "resignation", effectiveDate, lastWorkingDate } });

  it("rejects effectiveDate today with a FUTURE lastWorkingDate (422, same code) and publishes nothing", async () => {
    const res = await sepLwd(today, iso(30));
    expect(res.statusCode).toBe(422);
    expect(JSON.stringify(res.json())).toContain("SEPARATION_DATE_IN_FUTURE");
    expect(commands.separateEmployee).not.toHaveBeenCalled();
  });

  it("accepts a past or today lastWorkingDate (202)", async () => {
    expect((await sepLwd(iso(-1), iso(-3))).statusCode).toBe(202);
    expect((await sepLwd(today, today)).statusCode).toBe(202);
  });
});
