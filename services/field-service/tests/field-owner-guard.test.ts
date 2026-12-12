/**
 * DEF-69: route reorder and visit check-out are limited to the route's assignee /
 * the visit's own agent or a field supervisor (field_admin / super_admin). Any
 * other agent gets 403, the refusal is audited, and nothing is published.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { signToken } from "@civitasone/auth";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "aaaaaaaa-0001-4000-8000-000000000001";
const OWNER = "aaaaaaaa-1111-4000-8000-000000000001";
const OTHER = "aaaaaaaa-2222-4000-8000-000000000002";
const ADMIN = "aaaaaaaa-3333-4000-8000-000000000003";
const TASK_ID = "bbbbbbbb-1111-4000-8000-000000000001";
const VISIT_ID = "cccccccc-1111-4000-8000-000000000001";
const ROUTE_ID = "dddddddd-1111-4000-8000-000000000001";

const H = vi.hoisted(() => ({
  visitFind: vi.fn(),
  routeFind: vi.fn(),
  publish: vi.fn(),
  enqueue: vi.fn(),
}));

vi.mock("../src/shared/db.js", () => ({
  db: { transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({}) },
  scopedRead: async () => [],
  sqlClient: { end: async () => {} },
}));
vi.mock("../src/shared/outbox.js", () => ({ enqueue: (...a: unknown[]) => H.enqueue(...a) }));
vi.mock("../src/shared/infra.js", () => ({
  cache: { getOrLoad: vi.fn(), invalidate: vi.fn(), makeKey: () => "k" },
  queue: { publish: (...a: unknown[]) => H.publish(...a) },
}));
vi.mock("../src/modules/tasks/repo.js", () => ({
  listAgents: vi.fn(async () => []), getKpis: vi.fn(async () => []),
  findById: vi.fn(), listByTenant: vi.fn(), insert: vi.fn(), update: vi.fn(),
  toView: (r: Record<string, unknown>) => r,
}));
vi.mock("../src/modules/visits/repo.js", () => ({
  listRecent: vi.fn(), findById: (...a: unknown[]) => H.visitFind(...a), findByTaskId: vi.fn(), findByAgent: vi.fn(),
  insert: vi.fn(), update: vi.fn(), toView: (r: Record<string, unknown>) => r,
}));
vi.mock("../src/modules/routes/repo.js", () => ({
  findById: (...a: unknown[]) => H.routeFind(...a), findByAssigneeAndDate: vi.fn(), listByTenant: vi.fn(),
  insert: vi.fn(), update: vi.fn(), toView: (r: Record<string, unknown>) => r,
}));
vi.mock("../src/modules/sync/repo.js", () => ({
  insertBatch: vi.fn(), getChangesSince: vi.fn(), toView: (r: Record<string, unknown>) => r,
}));

import { buildApp } from "../src/app.js";

const auth = (sub: string, roles: string[]) => ({
  authorization: `Bearer ${signToken({ sub, tid: TENANT, roles, sid: "s" }, SECRET)}`,
});
const visit = () => ({
  id: VISIT_ID, tenantId: TENANT, taskId: TASK_ID, agentId: OWNER,
  checkInAt: new Date("2025-01-01T10:00:00Z"), checkOutAt: null, version: 1,
});
const route = () => ({
  id: ROUTE_ID, tenantId: TENANT, assigneeId: OWNER, status: "optimized",
  waypoints: [{ taskId: TASK_ID }, { taskId: TASK_ID }], optimizedOrder: [0, 1], version: 1,
});

beforeEach(() => {
  vi.clearAllMocks();
  H.publish.mockResolvedValue(undefined);
  H.visitFind.mockResolvedValue(visit());
  H.routeFind.mockResolvedValue(route());
});

const CASES: Array<[string, string, string, Record<string, unknown>, string, string]> = [
  ["route reorder", "PATCH", `/v1/field/routes/${ROUTE_ID}/reorder`, { optimizedOrder: [1, 0], version: 1 }, "field.route.reorder.denied", ROUTE_ID],
  ["visit check-out", "POST", `/v1/field/visits/${VISIT_ID}/check-out`, { notes: "done" }, "field.visit.check-out.denied", VISIT_ID],
];

describe.each(CASES)("%s", (_n, method, url, payload, deniedAction, resourceId) => {
  it("403 for a non-assignee field_agent, audited as denied, nothing published", async () => {
    const app = await buildApp();
    const r = await app.inject({ method: method as "POST" | "PATCH", url, headers: auth(OTHER, ["field_agent"]), payload });
    expect(r.statusCode).toBe(403);
    expect(H.publish).not.toHaveBeenCalled();
    expect(H.enqueue).toHaveBeenCalledOnce();
    expect(H.enqueue.mock.calls[0]![1]).toMatchObject({
      topic: "audit.event.record",
      actorId: OTHER,
      payload: { action: deniedAction, outcome: "denied", resourceId },
    });
    await app.close();
  });

  it("202 for the assignee", async () => {
    const app = await buildApp();
    const r = await app.inject({ method: method as "POST" | "PATCH", url, headers: auth(OWNER, ["field_agent"]), payload });
    expect(r.statusCode).toBe(202);
    expect(H.publish).toHaveBeenCalledOnce();
    await app.close();
  });

  it.each(["field_admin", "super_admin"])("202 for %s regardless of assignment", async (role) => {
    const app = await buildApp();
    const r = await app.inject({ method: method as "POST" | "PATCH", url, headers: auth(ADMIN, [role]), payload });
    expect(r.statusCode).toBe(202);
    expect(H.publish).toHaveBeenCalledOnce();
    await app.close();
  });
});
