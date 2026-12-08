/**
 * DEF-17: government adapters must FAIL CLOSED. A key env var alone never yields a "verified" answer; success is
 * reported only from a real provider response; sandbox results are labelled and never verified.
 */
import { describe, it, expect, afterAll, afterEach, vi } from "vitest";
import { signToken } from "@civitasone/auth";
import { buildApp } from "../src/app.js";
import { sandboxMode } from "../src/modules/gov-integrations/routes.js";
import { sqlClient } from "../src/shared/db.js";

const SECRET = process.env.JWT_SECRET as string;
const TENANT = "aaaaaaaa-1111-4000-8000-000000000617";
const bearer = () => ({ authorization: `Bearer ${signToken({ sub: "def17-actor", tid: TENANT, roles: ["identity_admin"], sid: "s17" }, SECRET, 3600)}` });
const ENVS = ["NIC_API_KEY", "NIC_API_URL", "GSTN_API_KEY", "GSTN_API_URL", "UIDAI_API_KEY", "UIDAI_API_URL", "GOV_ADAPTER_MODE", "NODE_ENV"];
const saved: Record<string, string | undefined> = Object.fromEntries(ENVS.map((k) => [k, process.env[k]]));

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ENVS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});
afterAll(async () => { await sqlClient.end(); });

async function pan() {
  const app = await buildApp();
  const r = await app.inject({ method: "POST", url: "/identity/gov/nic/validate-pan", headers: bearer(), payload: { pan: "ABCDE1234F" } });
  await app.close();
  return r;
}

describe("DEF-17: gov adapters fail closed", () => {
  it("API key set but NO provider URL -> 503, never a fake verified", async () => {
    process.env.NIC_API_KEY = "k"; delete process.env.NIC_API_URL;
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    const r = await pan();
    expect(r.statusCode).toBe(503);
    expect(r.json().code).toBe("NOT_CONFIGURED");
    expect(JSON.stringify(r.json())).not.toContain("verified");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("calls the provider and reports verified ONLY from the provider payload", async () => {
    process.env.NIC_API_KEY = "k"; process.env.NIC_API_URL = "https://nic.example.test";
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ valid: false }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    const r = await pan();
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ valid: false, verified: false, mode: "live", providerCall: true, sandbox: false });
  });

  it("provider says valid:true -> verified true, labelled live", async () => {
    process.env.NIC_API_KEY = "k"; process.env.NIC_API_URL = "https://nic.example.test";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ valid: true, name: "A B" }), { status: 200 })));
    const r = await pan();
    expect(r.json().data).toMatchObject({ valid: true, verified: true, mode: "live", providerCall: true });
  });

  it("truthy-but-not-true provider values do not verify", async () => {
    process.env.NIC_API_KEY = "k"; process.env.NIC_API_URL = "https://nic.example.test";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ valid: "true" }), { status: 200 })));
    expect((await pan()).json().data.verified).toBe(false);
  });

  it("provider non-2xx -> 502 PROVIDER_ERROR", async () => {
    process.env.NIC_API_KEY = "k"; process.env.NIC_API_URL = "https://nic.example.test";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    const r = await pan();
    expect(r.statusCode).toBe(502);
    expect(r.json().code).toBe("PROVIDER_ERROR");
  });

  it("provider network failure / non-JSON -> 502, never success", async () => {
    process.env.NIC_API_KEY = "k"; process.env.NIC_API_URL = "https://nic.example.test";
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNRESET"); }));
    expect((await pan()).statusCode).toBe(502);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not json", { status: 200 })));
    expect((await pan()).statusCode).toBe(502);
  });

  it("sandbox mode returns a LABELLED stub: verified false, no provider call, no fabricated identity data", async () => {
    process.env.NIC_API_KEY = "k"; process.env.GOV_ADAPTER_MODE = "sandbox"; process.env.NODE_ENV = "test";
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    const r = await pan();
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toMatchObject({ mode: "sandbox", sandbox: true, providerCall: false, verified: false, valid: false });
    expect(JSON.stringify(r.json())).not.toMatch(/VERIFIED"|Verified Entity/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sandbox mode is refused in production", () => {
    process.env.GOV_ADAPTER_MODE = "sandbox";
    process.env.NODE_ENV = "test";
    expect(sandboxMode()).toBe(true);
    process.env.NODE_ENV = "production";
    expect(sandboxMode()).toBe(false);
    delete process.env.NODE_ENV;
    expect(sandboxMode()).toBe(false); // unset NODE_ENV must also refuse sandbox
    process.env.NODE_ENV = "";
    expect(sandboxMode()).toBe(false);
  });

  it("GSTN verify and Aadhaar otp-init also never fabricate success from a key alone", async () => {
    process.env.GSTN_API_KEY = "k"; process.env.UIDAI_API_KEY = "k"; delete process.env.GSTN_API_URL; delete process.env.UIDAI_API_URL;
    const app = await buildApp();
    const g = await app.inject({ method: "GET", url: "/identity/gov/gstn/verify/29AABCT1234A1ZH", headers: bearer() });
    const a = await app.inject({ method: "POST", url: "/identity/gov/aadhaar/otp-init", headers: bearer(), payload: { aadhaarNumber: "123456789012" } });
    await app.close();
    expect(g.statusCode).toBe(503);
    expect(a.statusCode).toBe(503);
  });
});
