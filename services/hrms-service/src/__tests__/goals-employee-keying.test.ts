/**
 * UAT HRMS-core G1: goals were keyed inconsistently -- self-created goals under
 * the Keycloak sub (actorId), HR-assigned goals under hrms_employees.id -- so an
 * employee could not see goals HR assigned to them. The routes now resolve the
 * actor to their employee id (employee/actor-link.ts) for create-default keying,
 * the GET /goals self path and the /checkin ownership check.
 * Route-level test: DB + actor lookup are mocked (in-memory goals table).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { signToken } from "@civitasone/auth";

type Goal = { id: string; tenant_id: string; employee_id: string; title: string; status: string; progress: number };
const { goals, state } = vi.hoisted(() => ({
  goals: [] as Array<Record<string, any>>,
  state: { empByActor: new Map<string, string>() },
}));

vi.mock("../modules/employee/actor-link.js", () => ({
  resolveEmployeeForActor: vi.fn(async (_t: string, actorId: string) => {
    const id = state.empByActor.get(actorId);
    return id ? { id } : undefined;
  }),
}));

// Minimal SQL interpreter for the handful of statements pulse-routes issues for goals.
vi.mock("@civitasone/db", () => ({
  withRawTenantGuc: async (_c: unknown, _t: string, fn: (tx: any) => Promise<unknown>) =>
    fn({
      unsafe: async (text: string, p: any[]) => {
        const t = text.replace(/\s+/g, " ");
        if (t.includes("FROM employee.hrms_employees")) return [{ ok: 1 }];
        if (t.startsWith("INSERT INTO hrms.goals")) {
          goals.push({ id: p[0], tenant_id: p[1], employee_id: p[2], title: p[3], status: "active", progress: 0,
            key_results: [], created_at: new Date().toISOString(), due_date: null });
          return [];
        }
        if (t.includes("FROM hrms.goals WHERE id = $1")) {
          return goals.filter((g) => g.id === p[0] && g.tenant_id === p[1] && (p[2] as string[]).includes(g.employee_id));
        }
        if (t.includes("FROM hrms.goals WHERE tenant_id = $1")) {
          return goals.filter((g) => g.tenant_id === p[0] && (p[1] as string[]).includes(g.employee_id) && (p[2] === "all" || g.status === p[2]));
        }
        return [];
      },
    }),
}));
vi.mock("../shared/db.js", () => ({ sqlPool: {}, sqlClient: {} }));

import { pulseGoalsRoutes } from "../modules/social/pulse-routes.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "f0160000-0000-4000-8000-0000000000a1";
const ASHA_ACTOR = "f0160000-0000-4000-8000-0000000000b1";
const ASHA_EMP = "f0160000-0000-4000-8000-0000000000c1";
const RAVI_ACTOR = "f0160000-0000-4000-8000-0000000000b2";
const RAVI_EMP = "f0160000-0000-4000-8000-0000000000c2";
const HR_ACTOR = "f0160000-0000-4000-8000-0000000000b3";
const tok = (sub: string, roles: string[]) =>
  ({ authorization: `Bearer ${signToken({ sub, tid: TENANT, roles, sid: "s-goals-key" }, SECRET)}` });

let app: FastifyInstance;
beforeAll(async () => { app = Fastify(); await app.register(pulseGoalsRoutes); await app.ready(); });
afterAll(async () => { await app.close(); });
beforeEach(() => {
  goals.length = 0;
  state.empByActor = new Map([[ASHA_ACTOR, ASHA_EMP], [RAVI_ACTOR, RAVI_EMP]]);
});

const seed = (employee_id: string, title: string): Goal => {
  const g = { id: crypto.randomUUID(), tenant_id: TENANT, employee_id, title, status: "active", progress: 0 };
  goals.push({ ...g, key_results: [], created_at: new Date().toISOString(), due_date: null });
  return g;
};

describe("goals are keyed by employee id", () => {
  it("self-created goal (no employeeId) is stored under the employee id, not the sub", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/hrms/goals", headers: tok(ASHA_ACTOR, ["employee"]),
      payload: { title: "Close Q4 payroll variance reports" } });
    expect(res.statusCode).toBe(201);
    expect(goals[0]!.employee_id).toBe(ASHA_EMP);
  });

  it("a goal HR assigns to an employee is visible to that employee's own GET /goals", async () => {
    const assigned = seed(ASHA_EMP, "Complete POSH refresher");
    const res = await app.inject({ method: "GET", url: "/v1/hrms/goals", headers: tok(ASHA_ACTOR, ["employee"]) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.map((g: any) => g.id)).toContain(assigned.id);
  });

  it("GET /goals?employeeId=<own employee id> is 200 for the employee, not 403", async () => {
    seed(ASHA_EMP, "Migrate leave balances");
    const res = await app.inject({ method: "GET", url: `/v1/hrms/goals?employeeId=${ASHA_EMP}`, headers: tok(ASHA_ACTOR, ["employee"]) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toHaveLength(1);
  });

  it("reading ANOTHER employee's goals is still 403 for a plain employee, 200 for HR", async () => {
    seed(RAVI_EMP, "Renew vendor contracts");
    const denied = await app.inject({ method: "GET", url: `/v1/hrms/goals?employeeId=${RAVI_EMP}`, headers: tok(ASHA_ACTOR, ["employee"]) });
    expect(denied.statusCode).toBe(403);
    const hr = await app.inject({ method: "GET", url: `/v1/hrms/goals?employeeId=${RAVI_EMP}`, headers: tok(HR_ACTOR, ["hr_admin"]) });
    expect(hr.statusCode).toBe(200);
    expect(hr.json().data).toHaveLength(1);
  });

  it("legacy goal stored under the actor sub stays visible to its creator", async () => {
    const legacy = seed(ASHA_ACTOR, "Legacy self-created goal");
    const res = await app.inject({ method: "GET", url: "/v1/hrms/goals", headers: tok(ASHA_ACTOR, ["employee"]) });
    expect(res.json().data.map((g: any) => g.id)).toContain(legacy.id);
  });

  it("an employee cannot create a goal for another employee without a manager/HR role", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/hrms/goals", headers: tok(ASHA_ACTOR, ["employee"]),
      payload: { title: "Reassign onboarding checklist", employeeId: RAVI_EMP } });
    expect(res.statusCode).toBe(403);
  });
});

describe("POST /goals/:id/checkin ownership", () => {
  it("the owner (by employee id) can check in on an HR-assigned goal; another employee gets 404", async () => {
    const g = seed(ASHA_EMP, "Complete POSH refresher");
    const other = await app.inject({ method: "POST", url: `/v1/hrms/goals/${g.id}/checkin`, headers: tok(RAVI_ACTOR, ["employee"]),
      payload: { progress: 30 } });
    expect(other.statusCode).toBe(404);
    const own = await app.inject({ method: "POST", url: `/v1/hrms/goals/${g.id}/checkin`, headers: tok(ASHA_ACTOR, ["employee"]),
      payload: { progress: 30 } });
    expect(own.statusCode).not.toBe(404);
    expect(own.statusCode).toBeLessThan(500);
  });
});
