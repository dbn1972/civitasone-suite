/**
 * DEF-05: the module guard must gate on the VERIFIED-claim tenant, never on a client-supplied x-tenant-id,
 * in every GATEWAY_JWT_EDGE_VERIFY mode (true / audit / off). The inbound header is stripped/overwritten
 * before the guard runs. Public webhook routes (DEF-02 / DEF-07) are unaffected.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { signToken } from "@civitasone/auth";
import { buildApp } from "../src/app.js";
import { applyConfig } from "../src/runtime-config.js";
import { _test as moduleGuardTest } from "../src/module-guard.js";

const SECRET = process.env.JWT_SECRET as string;
const LICENSED = "aaaaaaaa-0000-4000-8000-000000000001"; // has finance
const UNLICENSED = "bbbbbbbb-0000-4000-8000-000000000002"; // does not

const tok = (tid: string) => signToken({ sub: "11111111-0000-4000-8000-000000000001", tid, roles: ["finance_officer"] }, SECRET, 3600);

let guardLookups: string[] = [];
let upstreamHeaders: Record<string, string | undefined> | undefined;

beforeEach(() => {
  moduleGuardTest.moduleCache.clear();
  guardLookups = [];
  upstreamHeaders = undefined;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/modules")) {
      const tid = /([0-9a-f]{8}-[0-9a-f-]{27})/i.exec(u)?.[1] ?? "";
      guardLookups.push(tid);
      const data = tid === LICENSED ? [{ name: "finance" }] : [{ name: "hrms" }];
      return new Response(JSON.stringify({ data, mode: "off" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    upstreamHeaders = init?.headers as Record<string, string>;
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  applyConfig({ jwtEdgeVerify: "true" });
  moduleGuardTest.moduleCache.clear();
});

async function call(mode: "true" | "audit" | "off", token: string, spoof: string) {
  applyConfig({ jwtEdgeVerify: mode });
  const app = await buildApp();
  const res = await app.inject({
    method: "GET", url: "/api/v1/finance/ledger",
    headers: { authorization: `Bearer ${token}`, "x-tenant-id": spoof },
  });
  await app.close();
  return res;
}

describe.each(["true", "audit", "off"] as const)("DEF-05 mode=%s", (mode) => {
  it("unlicensed tenant spoofing the licensed tenant id is gated as ITSELF (403)", async () => {
    const res = await call(mode, tok(UNLICENSED), LICENSED);
    expect(res.statusCode).toBe(403);
    expect(guardLookups).not.toContain(LICENSED);
    expect(guardLookups).toContain(UNLICENSED);
  });

  it("licensed tenant spoofing an unlicensed id is still gated as ITSELF (allowed)", async () => {
    const res = await call(mode, tok(LICENSED), UNLICENSED);
    expect(res.statusCode).toBe(200);
    expect(guardLookups).not.toContain(UNLICENSED);
  });
});

describe("DEF-05 unverifiable token", () => {
  it("audit mode + invalid token: spoofed header is never used for gating", async () => {
    const res = await call("audit", "not.a.jwt", LICENSED);
    expect(guardLookups).not.toContain(LICENSED);
    expect(res.statusCode).not.toBe(403 + 1000); // no tenant lookup happened at all
    expect(guardLookups).toHaveLength(0);
    expect(upstreamHeaders?.["x-tenant-id"]).toBeUndefined();
  });
});

describe("DEF-05 does not disturb public webhook passthroughs (DEF-02 / DEF-07)", () => {
  for (const url of ["/api/v1/tenant/webhooks/razorpay"]) {
    it(`${url}: anonymous, raw body, signature kept, identity dropped`, async () => {
      applyConfig({ jwtEdgeVerify: "true" });
      const app = await buildApp();
      const raw = "{ \"a\" : 1 }";
      const res = await app.inject({
        method: "POST", url,
        headers: { "content-type": "application/json", "x-razorpay-signature": "ab".repeat(32), "x-tenant-id": UNLICENSED },
        payload: raw,
      });
      expect(res.statusCode).toBe(200);
      expect(guardLookups).toHaveLength(0);
      expect(upstreamHeaders?.["x-razorpay-signature"]).toBe("ab".repeat(32));
      expect(upstreamHeaders?.["x-tenant-id"]).toBeUndefined();
      await app.close();
    });
  }
});
