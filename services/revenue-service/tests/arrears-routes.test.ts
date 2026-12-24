/**
 * Arrears module — route-level integration tests.
 *
 * Covers: POST /instalments 202, POST /write-offs 202, GET /write-offs/:id,
 * PATCH /write-offs/:id/decide 202, POST /recovery-referrals 202,
 * GET /assessees/:id/instalments paginated, 400/401/403 error paths,
 * and cross-tenant isolation on GET /write-offs/:id.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { signToken } from "@civitasone/auth";

const SECRET = "test_secret_for_civitasone_32chr";
const TENANT_ID = "t1111111-1111-1111-1111-111111111111";
const TENANT_B_ID = "t9999999-9999-9999-9999-999999999999";
const USER_ID = "u1111111-1111-1111-1111-111111111111";
const ASSESSEE_ID = "a2222222-2222-2222-2222-222222222222";
const WRITEOFF_ID = "33333333-3333-3333-3333-333333333333";
const WAIVER_ID = "44444444-4444-4444-4444-444444444444";

function makeToken(roles: string[], tenantId: string = TENANT_ID) {
  return signToken({ sub: USER_ID, tid: tenantId, roles, sid: "s1" }, SECRET, 3600);
}

const AUTH = { authorization: `Bearer ${makeToken(["revenue_admin"])}` };
const BAD_ROLE = { authorization: `Bearer ${makeToken(["employee"])}` };
const AUTH_TENANT_B = { authorization: `Bearer ${makeToken(["revenue_admin"], TENANT_B_ID)}` };

// Seeded per-tenant write-off store used only by the findWriteOffById mock
// below, so GET /v1/revenue/write-offs/:id tests can assert on real field
// values (amount, reason, status) and on cross-tenant isolation without a
// live database.
const WRITEOFF_STORE: Record<string, { tenantId: string; [k: string]: unknown }> = {
  [WRITEOFF_ID]: {
    id: WRITEOFF_ID,
    tenantId: TENANT_ID,
    assesseeId: ASSESSEE_ID,
    amountMinor: 100000n,
    reason: "Unrecoverable after legal proceedings",
    status: "pending",
    makerUserId: "maker-11111111-1111-1111-1111-111111111111",
    checkerUserId: null,
  },
};

// GAP-REVENUE-WAIVERS-03: seeded waiver store for the findWaiverById mock.
const WAIVER_STORE: Record<string, { tenantId: string; [k: string]: unknown }> = {
  [WAIVER_ID]: {
    id: WAIVER_ID,
    tenantId: TENANT_ID,
    demandId: "d1111111-1111-1111-1111-111111111111",
    amountMinor: "25000",
    reason: "Hardship — penalty remission",
    status: "pending",
    requestedBy: "maker-11111111-1111-1111-1111-111111111111",
    decidedBy: null,
  },
};

vi.mock("../src/modules/arrears/repo.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/modules/arrears/repo.js")>();
  return {
    ...original,
    // List repos return { rows, total } (limit/offset are applied in SQL).
    listInstalmentPlans: vi.fn(async () => ({ rows: [], total: 0 })),
    // Owner decision #6: a new write-off targets a demand; the sync check reads its assessee/FY/balance.
    getWriteOffTarget: vi.fn(async (_t: string, demandId: string) =>
      demandId === "d1111111-1111-1111-1111-111111111111"
        ? { assesseeId: "a2222222-2222-2222-2222-222222222222", financialYear: "2024-2025", balanceMinor: 10_000_000n }
        : null,
    ),
    findWriteOffById: vi.fn(async (tenantId: string, id: string) => {
      const row = WRITEOFF_STORE[id];
      if (!row || row.tenantId !== tenantId) return null;
      return row;
    }),
    // GAP-REVENUE-WRITE-OFFS-02: list endpoint for the checker queue.
    listWriteOffs: vi.fn(
      async (tenantId: string, opts: { status?: string; limit: number; offset: number }) => {
        const all = Object.values(WRITEOFF_STORE).filter(
          (r) => r.tenantId === tenantId && (!opts.status || r.status === opts.status),
        );
        return { rows: all.slice(opts.offset, opts.offset + opts.limit), total: all.length };
      },
    ),
    // GAP-REVENUE-WAIVERS-03: single-record fetch for the waiver decide screen.
    findWaiverById: vi.fn(async (tenantId: string, id: string) => {
      const row = WAIVER_STORE[id];
      if (!row || row.tenantId !== tenantId) return null;
      return row;
    }),
  };
});

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock("../src/shared/db.js", () => ({
  db: {
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})),
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
  },
  sqlClient: { end: vi.fn() },
  dbFor: vi.fn(),
  sqlClientFor: vi.fn(),
  tierOf: vi.fn(),
  dbForRead: vi.fn(),
}));

vi.mock("../src/shared/infra.js", () => ({
  cache: {
    put: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(null),
    getOrLoad: vi.fn().mockResolvedValue([]),
    invalidate: vi.fn().mockResolvedValue(undefined),
  },
  queue: {
    publish: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    healthCheck: vi.fn().mockResolvedValue({ healthy: true }),
  },
}));

// Bridge authPlugin (sets req.ctx) → revenue-service resolveContext (reads req.user)
vi.mock("../src/shared/context.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/shared/context.js")>();
  return {
    ...original,
    resolveContext: (req: any) => {
      const ctx = req.ctx;
      if (!ctx || ctx.actorId === "system" || ctx.actorId === "anonymous") {
        throw new original.HttpError(401, "UNAUTHENTICATED", "missing authentication");
      }
      return {
        actorId: ctx.actorId,
        tenantId: ctx.tenantId,
        roles: ctx.roles ?? [],
        sessionId: ctx.sessionId ?? "",
        correlationId: ctx.correlationId ?? req.id,
      };
    },
  };
});

// ── App Setup ─────────────────────────────────────────────────────────────────

let app: FastifyInstance;

beforeAll(async () => {
  const { buildApp } = await import("../src/app.js");
  app = await buildApp();
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

// ── POST /v1/revenue/instalments ──────────────────────────────────────────────

describe("POST /v1/revenue/instalments", () => {
  const VALID_BODY = {
    assesseeId: ASSESSEE_ID,
    instalmentCount: 6,
    startDate: "2024-07-01",
  };

  it("returns 202 with valid body and correct role", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/instalments", headers: AUTH, payload: VALID_BODY });
    expect(res.statusCode).toBe(202);
    expect(res.json().data).toHaveProperty("messageId");
  });

  it("returns 400 with invalid instalmentCount (must be >= 2)", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/instalments", headers: AUTH, payload: { ...VALID_BODY, instalmentCount: 1 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_FAILED");
  });

  it("returns 400 with invalid date format", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/instalments", headers: AUTH, payload: { ...VALID_BODY, startDate: "01-07-2024" } });
    expect(res.statusCode).toBe(400);
  });

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/instalments", payload: VALID_BODY });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 with wrong role", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/instalments", headers: BAD_ROLE, payload: VALID_BODY });
    expect(res.statusCode).toBe(403);
  });
});

// ── POST /v1/revenue/write-offs ───────────────────────────────────────────────

describe("POST /v1/revenue/write-offs", () => {
  const VALID_BODY = {
    assesseeId: ASSESSEE_ID,
    // Owner decision #6: demandId is mandatory on a new write-off.
    demandId: "d1111111-1111-1111-1111-111111111111",
    amountMinor: "100000",
    reason: "Unrecoverable after legal proceedings",
  };

  it("returns 202 with valid body", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/write-offs", headers: AUTH, payload: VALID_BODY });
    expect(res.statusCode).toBe(202);
    expect(res.json().data).toHaveProperty("messageId");
  });

  it("accepts demandId + a (now ignored) client financialYear (GAP-REVENUE-WRITE-OFFS-03)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/revenue/write-offs",
      headers: AUTH,
      payload: { ...VALID_BODY, demandId: "d1111111-1111-1111-1111-111111111111", financialYear: "2024-25" },
    });
    expect(res.statusCode).toBe(202);
  });

  it("rejects a non-UUID demandId with 400 (GAP-REVENUE-WRITE-OFFS-03)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/revenue/write-offs",
      headers: AUTH,
      payload: { ...VALID_BODY, demandId: "not-a-uuid" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 with missing required fields", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/write-offs", headers: AUTH, payload: { reason: "X" } });
    expect(res.statusCode).toBe(400);
  });

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/write-offs", payload: VALID_BODY });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 with wrong role", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/write-offs", headers: BAD_ROLE, payload: VALID_BODY });
    expect(res.statusCode).toBe(403);
  });
});

// ── GET /v1/revenue/write-offs (list / checker queue) ──────────────────────────

describe("GET /v1/revenue/write-offs (GAP-REVENUE-WRITE-OFFS-02)", () => {
  it("returns 200 with a paginated list the checker can discover (no UUID needed)", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/revenue/write-offs", headers: AUTH });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(Array.isArray(json.data)).toBe(true);
    expect(json.data.some((w: { id: string }) => w.id === WRITEOFF_ID)).toBe(true);
    expect(json.meta).toHaveProperty("total");
  });

  it("filters by status=pending for the approval queue", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/revenue/write-offs?status=pending", headers: AUTH });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.every((w: { status: string }) => w.status === "pending")).toBe(true);
  });

  it("is tenant-scoped — another tenant does not see this write-off", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/revenue/write-offs", headers: AUTH_TENANT_B });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.some((w: { id: string }) => w.id === WRITEOFF_ID)).toBe(false);
  });

  it("rejects an invalid status with 400", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/revenue/write-offs?status=bogus", headers: AUTH });
    expect(res.statusCode).toBe(400);
  });

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/revenue/write-offs" });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 with wrong role", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/revenue/write-offs", headers: BAD_ROLE });
    expect(res.statusCode).toBe(403);
  });
});

// ── GET /v1/revenue/write-offs/:id ─────────────────────────────────────────────

describe("GET /v1/revenue/write-offs/:id", () => {
  it("returns 200 with the full write-off record (amount, reason, status, requester)", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/write-offs/${WRITEOFF_ID}`, headers: AUTH });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.data.id).toBe(WRITEOFF_ID);
    expect(json.data.amountMinor).toBe("100000");
    expect(json.data.reason).toBe("Unrecoverable after legal proceedings");
    expect(json.data.status).toBe("pending");
    expect(json.data.makerUserId).toBe("maker-11111111-1111-1111-1111-111111111111");
  });

  it("returns 404 for an unknown write-off id", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/revenue/write-offs/99999999-9999-9999-9999-999999999999",
      headers: AUTH,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("NOT_FOUND");
  });

  it("returns 404 (not the other tenant's data) when a different tenant requests this write-off — cross-tenant isolation", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/write-offs/${WRITEOFF_ID}`, headers: AUTH_TENANT_B });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("NOT_FOUND");
  });

  it("returns 400 with invalid UUID param", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/revenue/write-offs/not-a-uuid", headers: AUTH });
    expect(res.statusCode).toBe(400);
  });

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/write-offs/${WRITEOFF_ID}` });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 with wrong role", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/write-offs/${WRITEOFF_ID}`, headers: BAD_ROLE });
    expect(res.statusCode).toBe(403);
  });
});

// ── PATCH /v1/revenue/write-offs/:id/decide ───────────────────────────────────

describe("PATCH /v1/revenue/write-offs/:id/decide", () => {
  const VALID_BODY = { approve: true, reason: "Finance approved" };

  it("returns 202 with valid body", async () => {
    const res = await app.inject({ method: "PATCH", url: `/v1/revenue/write-offs/${WRITEOFF_ID}/decide`, headers: AUTH, payload: VALID_BODY });
    expect(res.statusCode).toBe(202);
    expect(res.json().data).toHaveProperty("messageId");
  });

  it("returns 400 with missing approve field", async () => {
    const res = await app.inject({ method: "PATCH", url: `/v1/revenue/write-offs/${WRITEOFF_ID}/decide`, headers: AUTH, payload: { reason: "X" } });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 with invalid UUID param", async () => {
    const res = await app.inject({ method: "PATCH", url: "/v1/revenue/write-offs/not-a-uuid/decide", headers: AUTH, payload: VALID_BODY });
    expect(res.statusCode).toBe(400);
  });

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "PATCH", url: `/v1/revenue/write-offs/${WRITEOFF_ID}/decide`, payload: VALID_BODY });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 with wrong role", async () => {
    const res = await app.inject({ method: "PATCH", url: `/v1/revenue/write-offs/${WRITEOFF_ID}/decide`, headers: BAD_ROLE, payload: VALID_BODY });
    expect(res.statusCode).toBe(403);
  });
});

// ── POST /v1/revenue/recovery-referrals ───────────────────────────────────────

describe("POST /v1/revenue/recovery-referrals", () => {
  const VALID_BODY = {
    assesseeId: ASSESSEE_ID,
    reason: "Persistent non-payment beyond 3 years",
  };

  it("returns 202 with valid body", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/recovery-referrals", headers: AUTH, payload: VALID_BODY });
    expect(res.statusCode).toBe(202);
    expect(res.json().data).toHaveProperty("messageId");
  });

  it("returns 400 with missing fields", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/recovery-referrals", headers: AUTH, payload: {} });
    expect(res.statusCode).toBe(400);
  });

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/recovery-referrals", payload: VALID_BODY });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 with wrong role", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/recovery-referrals", headers: BAD_ROLE, payload: VALID_BODY });
    expect(res.statusCode).toBe(403);
  });
});

// ── GET /v1/revenue/assessees/:id/instalments (paginated) ─────────────────────

describe("GET /v1/revenue/assessees/:id/instalments", () => {
  it("returns 200 with paginated response", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/assessees/${ASSESSEE_ID}/instalments`, headers: AUTH });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json).toHaveProperty("data");
    expect(json).toHaveProperty("meta");
    expect(json.meta).toHaveProperty("page");
    expect(json.meta).toHaveProperty("pageSize");
    expect(json.meta).toHaveProperty("total");
  });

  it("returns 400 with invalid UUID param", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/revenue/assessees/not-a-uuid/instalments", headers: AUTH });
    expect(res.statusCode).toBe(400);
  });

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/assessees/${ASSESSEE_ID}/instalments` });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 with wrong role", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/assessees/${ASSESSEE_ID}/instalments`, headers: BAD_ROLE });
    expect(res.statusCode).toBe(403);
  });
});

// ── GET /v1/revenue/waivers/:id + decide (GAP-REVENUE-WAIVERS-03) ───────────────

describe("GET /v1/revenue/waivers/:id", () => {
  it("returns 200 with the waiver (amount, reason, status, requester) so the checker never decides blind", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/waivers/${WAIVER_ID}`, headers: AUTH });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.data.id).toBe(WAIVER_ID);
    expect(json.data.amountMinor).toBe("25000");
    expect(json.data.status).toBe("pending");
    expect(json.data.requestedBy).toBe("maker-11111111-1111-1111-1111-111111111111");
  });

  it("returns 404 for an unknown waiver id", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/revenue/waivers/99999999-9999-9999-9999-999999999999", headers: AUTH });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("NOT_FOUND");
  });

  it("returns 404 for another tenant — cross-tenant isolation", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/waivers/${WAIVER_ID}`, headers: AUTH_TENANT_B });
    expect(res.statusCode).toBe(404);
  });

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/waivers/${WAIVER_ID}` });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 with wrong role", async () => {
    const res = await app.inject({ method: "GET", url: `/v1/revenue/waivers/${WAIVER_ID}`, headers: BAD_ROLE });
    expect(res.statusCode).toBe(403);
  });
});

describe("decide a waiver (POST and PATCH both accepted)", () => {
  const BODY = { approve: true, reason: "Approved by second officer" };

  it("returns 202 for PATCH /v1/revenue/waivers/:id/decide (consistent with refunds/write-offs)", async () => {
    const res = await app.inject({ method: "PATCH", url: `/v1/revenue/waivers/${WAIVER_ID}/decide`, headers: AUTH, payload: BODY });
    expect(res.statusCode).toBe(202);
  });

  it("still returns 202 for the original POST decide", async () => {
    const res = await app.inject({ method: "POST", url: `/v1/revenue/waivers/${WAIVER_ID}/decide`, headers: AUTH, payload: BODY });
    expect(res.statusCode).toBe(202);
  });

  it("returns 400 with missing approve field", async () => {
    const res = await app.inject({ method: "PATCH", url: `/v1/revenue/waivers/${WAIVER_ID}/decide`, headers: AUTH, payload: { reason: "x" } });
    expect(res.statusCode).toBe(400);
  });

  it("returns 403 with wrong role", async () => {
    const res = await app.inject({ method: "PATCH", url: `/v1/revenue/waivers/${WAIVER_ID}/decide`, headers: BAD_ROLE, payload: BODY });
    expect(res.statusCode).toBe(403);
  });
});


// ── UAT T-EDGE bundle 21: POST /v1/revenue/demand-notices boundary checks ──────
describe("POST /v1/revenue/demand-notices -- real dates and a non-blank notice number (TE-01/06/12)", () => {
  const body = (over: Record<string, unknown>) => ({ assesseeId: ASSESSEE_ID, noticeNo: "DN-B21-1", servedOn: "2026-08-01", ...over });
  it.each([
    ["R01 served on 2026-02-29", { servedOn: "2026-02-29" }, "servedOn", "DATE_INVALID"],
    ["R02 served on 2026-04-31", { servedOn: "2026-04-31" }, "servedOn", "DATE_INVALID"],
    ["served on 1990-01-01", { servedOn: "1990-01-01" }, "servedOn", "DATE_TOO_EARLY"],
    ["R07 notice no of 4 spaces", { noticeNo: "    " }, "noticeNo", "TEXT_BLANK"],
  ])("%s -> 400 with a field code and a plain message (not raw zod JSON)", async (_l, over, field, code) => {
    const res = await app.inject({ method: "POST", url: "/v1/revenue/demand-notices", headers: AUTH, payload: body(over) });
    expect(res.statusCode).toBe(400);
    const err = res.json().error as { code: string; message: string; fieldErrors: Array<{ field: string; code?: string }> };
    expect(err.code).toBe("VALIDATION_FAILED");
    expect(err.message).toBe("Please correct the highlighted fields and try again.");
    expect(err.fieldErrors.find((f) => f.field === field)?.code).toBe(code);
  });
});
