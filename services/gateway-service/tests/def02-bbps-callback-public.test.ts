/**
 * DEF-02: the BBPS gateway callback must reach revenue-service anonymously and BYTE-EXACT (the HMAC is over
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

describe("BBPS callback public route", () => {
  it("forwards the exact raw body + x-bbps-signature, drops identity headers", async () => {
    const app = await buildApp();
    const raw = '{ "tenantId" : "t",  "bbpsTxnId":"X1" ,"amountMinor":"100"}';
    const res = await app.inject({
      method: "POST", url: "/api/v1/revenue/bbps/callback",
      headers: { "content-type": "application/json", "x-bbps-signature": "ab".repeat(32), "x-tenant-id": "evil", "x-actor-id": "evil", authorization: "Bearer junk" },
      payload: raw,
    });
    expect(res.statusCode).toBe(202);
    expect(upstreamCalls.some((u) => u.includes("/v1/revenue/bbps/callback"))).toBe(true);
    expect(upstreamInit?.body).toBe(raw);
    const h = upstreamInit?.headers as Record<string, string>;
    expect(h["x-bbps-signature"]).toBe("ab".repeat(32));
    expect(h["x-tenant-id"]).toBeUndefined();
    expect(h["x-actor-id"]).toBeUndefined();
    expect(h["authorization"]).toBeUndefined();
    await app.close();
  });

  it("keeps every other revenue/bbps route (and look-alike paths) behind edge auth", async () => {
    const app = await buildApp();
    for (const url of ["/api/v1/revenue/bbps/pay-bill", "/api/v1/revenue/bbps/fetch-bill", "/api/v1/revenue/bbps/callbackx", "/api/v1/revenue/bbps/callback/x", "/api/v1/revenue/receipts"]) {
      const res = await app.inject({ method: "POST", url, payload: {} });
      expect(res.statusCode).toBe(401);
    }
    expect(upstreamCalls).toHaveLength(0);
    await app.close();
  });
});
