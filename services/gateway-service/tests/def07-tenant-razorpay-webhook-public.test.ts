/**
 * DEF-07: the Razorpay plan-upgrade webhook must reach tenant-service anonymously and BYTE-EXACT (the HMAC is over
 * the raw body), with the signature header forwarded and identity headers dropped. Nothing else under
 * /api/v1/revenue becomes public.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildApp } from "../src/app.js";

let upstreamCalls: string[] = [];
let upstreamInit: RequestInit | undefined;

beforeEach(() => {
  upstreamCalls = [];
  upstreamInit = undefined;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    upstreamCalls.push(String(url));
    upstreamInit = init;
    return new Response("{}", { status: 202, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("tenant Razorpay webhook public route", () => {
  it("forwards the exact raw body + x-razorpay-signature, drops identity headers", async () => {
    const app = await buildApp();
    const raw = '{ "tenantId" : "t",  "bbpsTxnId":"X1" ,"amountMinor":"100"}';
    const res = await app.inject({
      method: "POST", url: "/api/v1/tenant/webhooks/razorpay",
      headers: { "content-type": "application/json", "x-razorpay-signature": "ab".repeat(32), "x-tenant-id": "evil", "x-actor-id": "evil", authorization: "Bearer junk" },
      payload: raw,
    });
    expect(res.statusCode).toBe(202);
    expect(upstreamCalls.some((u) => u.includes("/v1/tenant/webhooks/razorpay"))).toBe(true);
    expect(upstreamInit?.body).toBe(raw);
    const h = upstreamInit?.headers as Record<string, string>;
    expect(h["x-razorpay-signature"]).toBe("ab".repeat(32));
    expect(h["x-tenant-id"]).toBeUndefined();
    expect(h["x-actor-id"]).toBeUndefined();
    expect(h["authorization"]).toBeUndefined();
    await app.close();
  });

  it("keeps every other revenue/bbps route (and look-alike paths) behind edge auth", async () => {
    const app = await buildApp();
    for (const url of ["/api/v1/tenant/webhooks", "/api/v1/tenant/webhooks/razorpayx", "/api/v1/tenant/webhooks/razorpay/x", "/api/v1/tenant/subscription/upgrade", "/api/v1/tenant/webhooks/payu"]) {
      const res = await app.inject({ method: "POST", url, payload: {} });
      expect(res.statusCode).toBe(401);
    }
    expect(upstreamCalls).toHaveLength(0);
    await app.close();
  });
});
