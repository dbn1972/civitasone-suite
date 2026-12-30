/**
 * Optimistic concurrency: the gateway must forward If-Match / If-None-Match upstream,
 * otherwise crm-service's ETag check silently no-ops (stale write -> 200 instead of 412).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { signToken } from "@civitasone/auth";
import { buildApp } from "../src/app.js";

const TOKEN = signToken({ sub: "actor-1", tid: "tenant-1", roles: ["super_admin"] }, process.env.JWT_SECRET as string, 3600);
let seen: Array<Record<string, string>> = [];

beforeEach(() => {
  seen = [];
  vi.stubGlobal("fetch", async (_url: string, init?: { headers?: Record<string, string> }) => {
    seen.push({ ...(init?.headers ?? {}) });
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("gateway forwards conditional-request headers", () => {
  it("passes if-match and if-none-match to the upstream request", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "PATCH",
      url: "/api/v1/crm/grievances/00000000-0000-4000-8000-000000000001/assign",
      headers: { authorization: `Bearer ${TOKEN}`, "if-match": "3", "if-none-match": "*", "content-type": "application/json" },
      payload: { assignedTo: "00000000-0000-4000-8000-000000000002" },
    });
    expect(res.statusCode).not.toBe(403);
    expect(seen.length).toBeGreaterThan(0);
    const h = Object.fromEntries(Object.entries(seen[0]!).map(([k, v]) => [k.toLowerCase(), v]));
    expect(h["if-match"]).toBe("3");
    expect(h["if-none-match"]).toBe("*");
    await app.close();
  });
});
