/**
 * Regularisation maker-checker (createdBy): the actor who RAISED a
 * regularisation must not approve or reject it, even when the request is for
 * a different employee (the hr_officer-raises-on-behalf case that the
 * subject-employee guard alone never caught). A different authorised HR
 * actor still succeeds. Same harness as attendance-self-approval-bypass.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "bbbbbbbb-c002-4000-8000-0000000000f3";
const REG_ID = "99999999-0000-4000-8000-000000000009";
const EMP_SUBJECT = "22222222-0000-0000-0000-000000000022";
const ACTOR_RAISER = "a1111111-0000-4000-8000-000000000011";
const ACTOR_OTHER_HR = "a2222222-0000-4000-8000-000000000022";

const tok = (sub: string) => signToken({ sub, tid: TENANT, roles: ["hr_officer"], sid: "sess-reg-mc" }, SECRET);

const scopedReadMock = vi.fn<(...args: unknown[]) => Promise<unknown[]>>();
const resolveEmployeeForActorMock = vi.fn();

vi.mock("../shared/db.js", () => {
  const sqlClientFn = (..._args: unknown[]) => Promise.resolve([]);
  sqlClientFn.end = vi.fn(async () => {});
  sqlClientFn.unsafe = vi.fn((..._args: unknown[]) => Promise.resolve([]));
  sqlClientFn.begin = vi.fn(async (fn: (tx: typeof sqlClientFn) => Promise<unknown>) => fn(sqlClientFn));
  return {
    db: { transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({}) },
    sqlClient: sqlClientFn,
    scopedRead: (...args: unknown[]) => scopedReadMock(...args),
  };
});
vi.mock("../shared/infra.js", () => ({
  queue: { publish: vi.fn(async () => {}), subscribe: vi.fn(), drain: vi.fn(async () => {}) },
  cache: { get: vi.fn(async () => null), set: vi.fn(async () => {}), del: vi.fn(async () => {}) },
}));
vi.mock("../modules/employee/actor-link.js", () => ({
  resolveEmployeeForActor: (...args: unknown[]) => resolveEmployeeForActorMock(...args),
}));

import { buildApp } from "../app.js";
import { sqlClient } from "../shared/db.js";

let app: FastifyInstance;
beforeAll(async () => { app = await buildApp(); });
afterAll(async () => { await app.close(); await sqlClient.end(); });
beforeEach(() => {
  scopedReadMock.mockReset();
  resolveEmployeeForActorMock.mockReset();
  resolveEmployeeForActorMock.mockResolvedValue(undefined); // deciders have no linked employee row
});

// 1st scopedRead = pending pre-check; 2nd = the guard's (employeeId, createdBy) lookup.
function seed() {
  scopedReadMock.mockResolvedValueOnce([{ id: REG_ID, status: "pending" }]);
  scopedReadMock.mockResolvedValueOnce([{ employeeId: EMP_SUBJECT, createdBy: ACTOR_RAISER }]);
}
const call = (action: "approve" | "reject", sub: string) => app.inject({
  method: "POST", url: `/v1/hrms/attendance/regularisations/${REG_ID}/${action}`,
  headers: { authorization: `Bearer ${tok(sub)}` },
  payload: action === "reject" ? { reason: "no" } : {},
});

describe("regularisation maker-checker (createdBy)", () => {
  it("403 SELF_APPROVAL_FORBIDDEN — the raiser cannot approve", async () => {
    seed();
    const r = await call("approve", ACTOR_RAISER);
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("SELF_APPROVAL_FORBIDDEN");
  });
  it("403 SELF_APPROVAL_FORBIDDEN — the raiser cannot reject", async () => {
    seed();
    const r = await call("reject", ACTOR_RAISER);
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("SELF_APPROVAL_FORBIDDEN");
  });
  it("202 — a different authorised approver can approve and reject", async () => {
    seed();
    expect((await call("approve", ACTOR_OTHER_HR)).statusCode).toBe(202);
    seed();
    expect((await call("reject", ACTOR_OTHER_HR)).statusCode).toBe(202);
  });
});
