/**
 * DEF-02 - POST /v1/revenue/bbps/callback: the BBPS gateway callback is the ONLY
 * route that can lead to a booked receipt, and it is authenticated purely by an
 * HMAC-SHA256 signature over the raw body. A typed/forged request must publish nothing.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const SECRET = "gateway-shared-secret-for-tests";

vi.mock("../src/shared/db.js", () => ({
  db: { transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})) },
  sqlClient: { end: vi.fn() },
  dbFor: vi.fn(), sqlClientFor: vi.fn(), tierOf: vi.fn(), dbForRead: vi.fn(),
}));

const publishSpy = vi.fn().mockResolvedValue(undefined);
vi.mock("../src/shared/infra.js", () => ({
  cache: {
    put: vi.fn().mockResolvedValue(undefined), get: vi.fn().mockResolvedValue(null),
    getOrLoad: vi.fn().mockResolvedValue([]), invalidate: vi.fn().mockResolvedValue(undefined),
  },
  queue: {
    publish: (...a: unknown[]) => publishSpy(...a), subscribe: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined), stop: vi.fn().mockResolvedValue(undefined),
    healthCheck: vi.fn().mockResolvedValue({ healthy: true }),
  },
}));

let app: FastifyInstance;
beforeAll(async () => {
  const { buildApp } = await import("../src/app.js");
  app = await buildApp();
  await app.ready();
});
afterAll(async () => { await app.close(); });

const body = { tenantId: TENANT_ID, bbpsTxnId: "TXN-9", gatewayRef: "GW-1", amountMinor: "200000", outcome: "success" };
const raw = JSON.stringify(body);
const sign = (s: string, key = SECRET) => createHmac("sha256", key).update(s, "utf8").digest("hex");
const post = (payload: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: "/v1/revenue/bbps/callback", payload, headers: { "content-type": "application/json", ...headers } });

describe("DEF-02 BBPS gateway callback", () => {
  beforeEach(() => { process.env.BBPS_ENABLED = "true"; process.env.BBPS_CALLBACK_SECRET = SECRET; publishSpy.mockClear(); });
  afterEach(() => { delete process.env.BBPS_ENABLED; delete process.env.BBPS_CALLBACK_SECRET; });

  it("rejects a callback with no signature (401) and publishes nothing", async () => {
    const res = await post(raw);
    expect(res.statusCode).toBe(401);
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it("rejects a forged signature / wrong key (401) and publishes nothing", async () => {
    const res = await post(raw, { "x-bbps-signature": sign(raw, "attacker-key") });
    expect(res.statusCode).toBe(401);
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it("rejects a body tampered after signing (401)", async () => {
    const sig = sign(raw);
    const res = await post(raw.replace("200000", "1"), { "x-bbps-signature": sig });
    expect(res.statusCode).toBe(401);
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when BBPS_CALLBACK_SECRET is not configured", async () => {
    delete process.env.BBPS_CALLBACK_SECRET;
    const res = await post(raw, { "x-bbps-signature": sign(raw) });
    expect(res.statusCode).toBe(503);
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it("accepts a correctly signed callback and publishes ONLY the confirm command", async () => {
    const res = await post(raw, { "x-bbps-signature": sign(raw) });
    expect(res.statusCode).toBe(202);
    expect(publishSpy).toHaveBeenCalledTimes(1);
    const [topic, msg] = publishSpy.mock.calls[0]!;
    expect(topic).toBe("revenue.bbps.confirm_payment");
    expect(msg.tenantId).toBe(TENANT_ID);
    expect(msg.payload).toMatchObject({ bbpsTxnId: "TXN-9", gatewayRef: "GW-1", amountMinor: "200000", outcome: "success" });
  });

  it("de-duplicates a redelivered callback via a deterministic messageId", async () => {
    await post(raw, { "x-bbps-signature": sign(raw) });
    await post(raw, { "x-bbps-signature": sign(raw) });
    expect(publishSpy.mock.calls[0]![1].messageId).toBe(publishSpy.mock.calls[1]![1].messageId);
  });

  it("is 403 BBPS_DISABLED when BBPS is not enabled", async () => {
    delete process.env.BBPS_ENABLED;
    const res = await post(raw, { "x-bbps-signature": sign(raw) });
    expect(res.statusCode).toBe(403);
    expect(publishSpy).not.toHaveBeenCalled();
  });
});
