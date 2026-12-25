/**
 * PATCH /v1/hrms/goals/:id (performance-dev-routes) must scope non-HR callers by
 * employee id (goals are keyed by hrms_employees.id), with legacy actorId-keyed
 * rows still editable by their creator. DB + actor lookup mocked.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { signToken } from "@civitasone/auth";

const { goals, state } = vi.hoisted(() => ({
  goals: [] as Array<{ id: string; tenant_id: string; employee_id: string }>,
  state: { empByActor: new Map<string, string>(), updates: 0 },
}));

vi.mock("../modules/employee/actor-link.js", () => ({
  resolveEmployeeForActor: vi.fn(async (_t: string, actorId: string) => {
    const id = state.empByActor.get(actorId);
    return id ? { id } : undefined;
  }),
}));
vi.mock("@civitasone/db", () => ({
  withRawTenantGuc: async (_c: unknown, _t: string, fn: (tx: any) => Promise<unknown>) =>
    fn({
      unsafe: async (text: string, p: any[]) => {
        const t = text.replace(/\s+/g, " ");
        if (t.startsWith("SELECT id FROM hrms.goals")) {
          return goals.filter((g) => g.id === p[0] && g.tenant_id === p[1] && (p[2] === null || (p[2] as string[]).includes(g.employee_id)));
        }
        if (t.startsWith("UPDATE hrms.goals")) { state.updates++; return []; }
        return [];
      },
    }),
}));
vi.mock("../shared/db.js", () => ({ sqlClient: {}, sqlPool: {} }));

import { performanceDevRoutes } from "../modules/gap-features/performance-dev-routes.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "f0180000-0000-4000-8000-0000000000a1";
const ASHA_ACTOR = "f0180000-0000-4000-8000-0000000000b1";
const ASHA_EMP = "f0180000-0000-4000-8000-0000000000c1";
const RAVI_ACTOR = "f0180000-0000-4000-8000-0000000000b2";
const RAVI_EMP = "f0180000-0000-4000-8000-0000000000c2";
const HR_ACTOR = "f0180000-0000-4000-8000-0000000000b3";
const tok = (sub: string, roles: string[]) =>
  ({ authorization: `Bearer ${signToken({ sub, tid: TENANT, roles, sid: "s-goal-patch" }, SECRET)}` });
const seed = (employee_id: string) => { const id = crypto.randomUUID(); goals.push({ id, tenant_id: TENANT, employee_id }); return id; };
const patch = (id: string, headers: Record<string, string>) =>
  app.inject({ method: "PATCH", url: `/v1/hrms/goals/${id}`, headers, payload: { progress: 55 } });

let app: FastifyInstance;
beforeAll(async () => { app = Fastify(); await app.register(performanceDevRoutes); await app.ready(); });
afterAll(async () => { await app.close(); });
beforeEach(() => {
  goals.length = 0; state.updates = 0;
  state.empByActor = new Map([[ASHA_ACTOR, ASHA_EMP], [RAVI_ACTOR, RAVI_EMP]]);
});

describe("PATCH /v1/hrms/goals/:id ownership", () => {
  it("employee can edit their own employee-id-keyed goal", async () => {
    expect((await patch(seed(ASHA_EMP), tok(ASHA_ACTOR, ["employee"]))).statusCode).toBe(200);
    expect(state.updates).toBe(1);
  });
  it("employee can edit their own legacy actorId-keyed goal", async () => {
    expect((await patch(seed(ASHA_ACTOR), tok(ASHA_ACTOR, ["employee"]))).statusCode).toBe(200);
  });
  it("a different employee gets 404 and nothing is updated", async () => {
    const res = await patch(seed(ASHA_EMP), tok(RAVI_ACTOR, ["employee"]));
    expect(res.statusCode).toBe(404);
    expect(state.updates).toBe(0);
  });
  it("HR may edit any goal", async () => {
    expect((await patch(seed(ASHA_EMP), tok(HR_ACTOR, ["hr_admin"]))).statusCode).toBe(200);
  });
});
