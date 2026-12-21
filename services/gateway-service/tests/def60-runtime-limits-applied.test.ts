/**
 * DEF-60: rate-limit and body-size limits pushed through PATCH /internal/config (runtime-config applyConfig) must
 * actually take effect. Before, only env values read at registration applied.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildApp } from "../src/app.js";
import { applyConfig, resetConfigOverrides, runtimeOverride } from "../src/runtime-config.js";
import { liveMax, runtimeBodyLimit } from "../src/app.js";

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); resetConfigOverrides(); });

describe("DEF-60 helpers", () => {
  it("liveMax keeps the env default until overridden, then follows the live value", () => {
    const f = liveMax("rateLimitMax", 1000);
    expect(f()).toBe(1000);
    applyConfig({ rateLimitMax: 50 });
    expect(runtimeOverride("rateLimitMax")).toBe(50);
    expect(f()).toBe(50);
  });
  it("runtimeBodyLimit: null without override; tightens; never raises; skips larger per-route limits", () => {
    expect(runtimeBodyLimit(undefined, 1_048_576)).toBeNull();
    applyConfig({ bodyLimitBytes: 2048 });
    expect(runtimeBodyLimit(undefined, 1_048_576)).toBe(2048);
    expect(runtimeBodyLimit(7_000_000, 1_048_576)).toBeNull();
    applyConfig({ bodyLimitBytes: 5_000_000 });
    expect(runtimeBodyLimit(undefined, 1_048_576)).toBe(1_048_576);
  });
});

describe("DEF-60 applied end to end", () => {
  const json = { "content-type": "application/json" };

  it("a request over the runtime body limit is rejected with 413 (declared length)", async () => {
    const app = await buildApp();
    const body = JSON.stringify({ x: "A".repeat(4000) });
    expect((await app.inject({ method: "POST", url: "/api/v1/finance/x", headers: json, payload: body })).statusCode).not.toBe(413);
    applyConfig({ bodyLimitBytes: 2048 });
    const res = await app.inject({ method: "POST", url: "/api/v1/finance/x", headers: json, payload: body });
    expect(res.statusCode).toBe(413);
    // small bodies still pass
    expect((await app.inject({ method: "POST", url: "/api/v1/finance/x", headers: json, payload: "{}" })).statusCode).not.toBe(413);
    await app.close();
  });

  it("a chunked body (no content-length) over the runtime limit is also rejected", async () => {
    const { Readable } = await import("node:stream");
    const app = await buildApp();
    applyConfig({ bodyLimitBytes: 2048 });
    const res = await app.inject({
      method: "POST", url: "/api/v1/finance/x", headers: { ...json, "transfer-encoding": "chunked" },
      payload: Readable.from([Buffer.from('{"x":"' + "A".repeat(4000)), Buffer.from('"}')]) as never,
    });
    expect(res.statusCode).toBe(413);
    await app.close();
  });

  it("the careers resume route keeps its own larger limit when the runtime limit is tightened", async () => {
    const app = await buildApp();
    applyConfig({ bodyLimitBytes: 2048 });
    const res = await app.inject({ method: "POST", url: "/api/v1/careers/resume", headers: json, payload: JSON.stringify({ c: "A".repeat(100_000) }) });
    expect(res.statusCode).not.toBe(413);
    await app.close();
  });

  it("a runtime rateLimitMax is applied: requests beyond it get 429", async () => {
    // Test isolation: @fastify/rate-limit uses a shared Redis store keyed by client IP, which is always
    // 127.0.0.1 under app.inject. Requests from any earlier test/service in the last 60s pollute the counter
    // and break the first-10-not-429 assertion. Force the in-memory limiter for a deterministic count.
    vi.stubEnv("REDIS_URL", "");
    vi.stubEnv("GATEWAY_REDIS_URL", "");
    const app = await buildApp();
    applyConfig({ rateLimitMax: 10 }); // minimum the validator allows
    const codes: number[] = [];
    for (let i = 0; i < 14; i++) codes.push((await app.inject({ method: "GET", url: "/health" })).statusCode);
    expect(codes.slice(0, 10).every((c) => c !== 429)).toBe(true);
    expect(codes.slice(10)).toContain(429);
    await app.close();
  });
});
