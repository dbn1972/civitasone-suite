/** WRK-N1: a work can be awarded only once; the second award is refused synchronously (409), not accepted then dropped. */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { FastifyInstance } from "fastify";

const existing = new Set<string>();
const createAwardCommand = vi.fn(async () => ({ id: "x", status: "accepted" as const, correlationId: "c" }));
vi.mock("../src/modules/tender/commands.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/modules/tender/commands.js")>();
  return { ...orig, createAwardCommand };
});
vi.mock("../src/modules/tender/repo.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/modules/tender/repo.js")>();
  return { ...orig, awardExistsForWork: vi.fn(async (_t: string, w: string) => existing.has(w)) };
});
vi.mock("../src/modules/contractor/repo.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/modules/contractor/repo.js")>();
  return { ...orig, findContractorByName: vi.fn(async () => ({ id: "c1", name: "ACME Builders" })) };
});

vi.mock("@civitasone/db", () => ({
  createTenantDb: () => ({
    sqlClient: { end: vi.fn() },
    db: { transaction: vi.fn((fn: Function) => fn({})) },
    dbFor: vi.fn(), sqlClientFor: vi.fn(), tierOf: vi.fn(), dbForRead: vi.fn(),
  }),
  createTenantTxHook: () => async () => {},
  tenantStorage: { enterWith: vi.fn() },
  runWithTenant: vi.fn((_t: string, fn: Function) => fn()),
}));
vi.mock("@civitasone/cache", () => ({
  Cache: class { getOrLoad(_k: string, fn: Function) { return fn(); } invalidate() { return Promise.resolve(); } },
}));
vi.mock("@civitasone/queue", () => ({
  createQueue: () => ({ publish: vi.fn().mockResolvedValue(undefined), subscribe: vi.fn(), start: vi.fn(), stop: vi.fn() }),
  MemoryQueue: class { publish = vi.fn().mockResolvedValue(undefined); subscribe = vi.fn(); start = vi.fn(); stop = vi.fn(); },
}));
vi.mock("@civitasone/observability", () => ({ registerOpsRoutes: vi.fn(), dbPing: vi.fn() }));
vi.mock("@civitasone/outbox", () => ({
  outboxMessages: {}, processed: {}, outboxSchema: {},
  enqueue: vi.fn(), markProcessed: vi.fn().mockResolvedValue(true), startRelay: vi.fn(() => setInterval(() => {}, 999999)),
}));
vi.mock("@civitasone/schemas/plugin", () => ({
  registerSchemaErrorHandler: (app: any, HttpError: any) => {
    app.setErrorHandler((err: any, _req: any, reply: any) => {
      if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
      if (err.name === "ZodError" || err.issues) return reply.status(400).send({ error: { code: "VALIDATION_ERROR", message: err.message } });
      return reply.status(500).send({ error: { code: "INTERNAL", message: "internal error" } });
    });
  },
}));
vi.mock("@civitasone/auth/plugin", () => ({
  authPlugin: Object.assign(async (app: any) => {
    app.decorateRequest("ctx", undefined);
    app.addHook("onRequest", async (req: any) => {
      const auth = req.headers?.authorization;
      if (!auth) return;
      try {
        const [, body] = auth.replace("Bearer ", "").split(".");
        const payload = JSON.parse(Buffer.from(body, "base64url").toString());
        (req as any).ctx = { tenantId: payload.tid, actorId: payload.sub, roles: payload.roles || [], correlationId: "c", sessionId: "s", actorType: "user" };
      } catch { /* leave ctx null */ }
    });
  }, { [Symbol.for("skip-override")]: true, [Symbol.for("fastify.display-name")]: "civitasone-auth" }),
}));
vi.mock("@civitasone/auth/context", () => {
  class AuthContextError extends Error { status: number; code: string; constructor(s: number, c: string, m: string) { super(m); this.status = s; this.code = c; } }
  return {
    resolveServiceContext: (req: any) => { if (!req.ctx) throw new AuthContextError(401, "UNAUTHENTICATED", "missing"); return req.ctx; },
    AuthContextError,
  };
});
vi.mock("@civitasone/auth", () => ({
  signToken: vi.fn(),
  hasAnyRole: (ctx: any, roles: string[]) => roles.some((r: string) => ctx.roles?.includes(r)),
}));

const TENANT = "11111111-bbbb-4000-8000-000000000001";
const ACTOR = "00000000-aaaa-4000-8000-000000000001";
function authHeader(roles: string[]) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify({ sub: ACTOR, tid: TENANT, roles, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  return { authorization: `Bearer ${header}.${body}.${Buffer.from("sig").toString("base64url")}` };
}

let app: FastifyInstance;
beforeAll(async () => { const { buildApp } = await import("../src/app.js"); app = await buildApp(); });
afterAll(async () => { await app.close(); });


const WORK = "00000000-2222-4000-8000-000000000001";
const body = (workId = WORK) => ({ workId, contractorName: "ACME Builders", acceptedAmountMinor: "100000" });

describe("POST /v1/works/tenders/award - WRK-N1 one award per work", () => {
  it("409 AWARD_ALREADY_EXISTS synchronously when the work already has an award (no command published)", async () => {
    existing.add(WORK);
    const res = await app.inject({ method: "POST", url: "/v1/works/tenders/award", headers: authHeader(["works_admin"]), payload: body() });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("AWARD_ALREADY_EXISTS");
    expect(createAwardCommand).not.toHaveBeenCalled();
  });

  it("202 for a work with no award yet, and the command is published once", async () => {
    existing.clear();
    const res = await app.inject({ method: "POST", url: "/v1/works/tenders/award", headers: authHeader(["works_admin"]), payload: body() });
    expect(res.statusCode).toBe(202);
    expect(createAwardCommand).toHaveBeenCalledTimes(1);
  });

  it("another work is unaffected by the first work's award", async () => {
    existing.clear(); existing.add(WORK);
    createAwardCommand.mockClear();
    const res = await app.inject({ method: "POST", url: "/v1/works/tenders/award", headers: authHeader(["works_admin"]), payload: body("00000000-2222-4000-8000-000000000002") });
    expect(res.statusCode).toBe(202);
  });
});
