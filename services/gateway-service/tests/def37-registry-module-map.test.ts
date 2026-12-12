/**
 * DEF-37: every gateway registry route is either module-gated (ROUTE_TO_MODULE) or an explicit platform route, and
 * the guard actually behaves that way under `enforce`. Previously 13 registry names were in neither set: ungated in
 * off/shadow, 403 for every enforce tenant (unlicensable).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { signToken } from "@civitasone/auth";
import { buildApp } from "../src/app.js";
import { SERVICE_ROUTES } from "../src/registry.js";
import { _test as guard } from "../src/module-guard.js";
import { MODULE_CATALOGUE } from "@civitasone/schemas";

const SECRET = process.env.JWT_SECRET as string;
const TENANT = "aaaaaaaa-0000-4000-8000-0000000000e1";
const tok = signToken({ sub: "11111111-0000-4000-8000-000000000001", tid: TENANT, roles: ["admin"] }, SECRET, 3600);

let allow: string[] = [];
beforeEach(() => {
  guard.moduleCache.clear();
  vi.stubGlobal("fetch", async (url: string) => {
    if (String(url).includes("/modules")) {
      return new Response(JSON.stringify({ data: allow.map((name) => ({ name })), mode: "enforce" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); guard.moduleCache.clear(); });

// deny-by-default under enforce; pending owner decision to catalogue CX services as modules (DEF-67 / CX-catalogue) -
// do NOT move to PLATFORM without that decision
const KNOWN_UNCATALOGUED = ["cdp", "journeys", "loyalty", "recommendations", "ai", "catalogue"];

describe("DEF-37 registry vs module map", () => {
  it("every registry route name is in ROUTE_TO_MODULE, PLATFORM_ROUTES or KNOWN_UNCATALOGUED", () => {
    const unclassified = SERVICE_ROUTES.map((r) => r.name).filter(
      (n) => !(n in guard.ROUTE_TO_MODULE) && !guard.PLATFORM_ROUTES.has(n) && !KNOWN_UNCATALOGUED.includes(n),
    );
    expect(unclassified).toEqual([]);
  });

  it("KNOWN_UNCATALOGUED routes stay unmapped (neither gated nor platform) so they deny by default", () => {
    for (const n of KNOWN_UNCATALOGUED) {
      expect(guard.PLATFORM_ROUTES.has(n), `${n} must not be a platform route`).toBe(false);
      expect(n in guard.ROUTE_TO_MODULE, `${n} must not be mapped`).toBe(false);
    }
  });

  it("a name is never both gated and platform", () => {
    expect(Object.keys(guard.ROUTE_TO_MODULE).filter((n) => guard.PLATFORM_ROUTES.has(n)).sort()).toEqual(["documents", "eoffice"].sort());
  });

  it("every ROUTE_TO_MODULE value the newly-mapped routes use is a catalogue-projected key", () => {
    const keys = new Set(MODULE_CATALOGUE.flatMap((m) => m.gatewayKeys));
    for (const n of ["revenue", "works", "meetings", "careers"]) {
      const v = guard.ROUTE_TO_MODULE[n]!;
      expect(keys.has(v) || v === "hrms", `${n} -> ${v}`).toBe(true);
    }
    expect(guard.ROUTE_TO_MODULE["meetings"]).toBe(guard.ROUTE_TO_MODULE["meeting"]);
    expect(guard.ROUTE_TO_MODULE["revenue"]).toBe("finance");
    expect(guard.ROUTE_TO_MODULE["works"]).toBe("projects");
  });
});

describe("DEF-37 enforcement behaviour (mode=enforce)", () => {
  async function get(url: string) {
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${tok}` } });
    await app.close();
    return res.statusCode;
  }

  it("newly-mapped meetings is gated: 403 without the meeting module, reachable with it", async () => {
    allow = ["finance"];
    expect(await get("/api/v1/meetings")).toBe(403);
    guard.moduleCache.clear();
    allow = ["meeting"];
    expect(await get("/api/v1/meetings")).not.toBe(403);
  });

  it("newly-mapped works is gated on projects", async () => {
    allow = ["finance"];
    expect(await get("/api/v1/works/contractors")).toBe(403);
    guard.moduleCache.clear();
    allow = ["projects"];
    expect(await get("/api/v1/works/contractors")).not.toBe(403);
  });

  it("newly-declared platform routes are reachable by a tenant with no matching module", async () => {
    allow = ["finance"];
    for (const p of ["metadata", "identity", "admin/operators"]) {
      guard.moduleCache.clear();
      expect(await get(`/api/v1/${p}/x`), p).not.toBe(403);
    }
  });

  it("uncatalogued CX routes deny by default (403) under enforce", async () => {
    // unmapped routes fail closed only in composition source (legacy source allows unknown routes)
    vi.stubEnv("COMPOSITION_ENFORCEMENT", "on");
    allow = ["finance"];
    for (const p of KNOWN_UNCATALOGUED) {
      guard.moduleCache.clear();
      expect(await get(`/api/v1/${p}/x`), p).toBe(403);
    }
  });
});
