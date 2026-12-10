/**
 * N-X8: x-tenant-id may select the tenant for a tid-less token ONLY with an explicit
 * opt-in (NODE_ENV=development AND ALLOW_HEADER_TENANT=true, or NODE_ENV=test).
 * A signed tid always wins and the header is ignored.
 */
import { describe, it, expect, afterEach } from "vitest";
import { randomBytes } from "node:crypto";
import { toRequestContext, isHeaderTenantAllowed, signToken, verifyToken } from "../src/index.js";

const ORIGINAL_ENV = { ...process.env };
const VICTIM = "bbbbbbbb-0000-4000-8000-0000000000e8";
const OWN = "aaaaaaaa-0000-4000-8000-0000000000e8";
afterEach(() => { process.env = { ...ORIGINAL_ENV }; });

function env(nodeEnv: string, flag?: string, deploy?: string) {
  process.env = { ...ORIGINAL_ENV, NODE_ENV: nodeEnv };
  delete process.env.ALLOW_HEADER_TENANT;
  delete process.env.DEPLOY_ENV;
  if (flag !== undefined) process.env.ALLOW_HEADER_TENANT = flag;
  if (deploy !== undefined) process.env.DEPLOY_ENV = deploy;
}
const tidless = { sub: "u", roles: ["officer"], sid: "s" } as never;

describe("N-X8 header-tenant opt-in", () => {
  it("development, DEPLOY_ENV unset, no opt-in: header rejected (no tenant)", () => {
    env("development");
    expect(isHeaderTenantAllowed()).toBe(false);
    expect(toRequestContext(tidless, "c", VICTIM).tenantId).toBe("");
  });
  it.each(["false", "1", "yes", ""])("development, ALLOW_HEADER_TENANT=%j: header rejected", (v) => {
    env("development", v);
    expect(toRequestContext(tidless, "c", VICTIM).tenantId).toBe("");
  });
  it("development + ALLOW_HEADER_TENANT=true: header selects tenant (dev path preserved)", () => {
    env("development", "true");
    expect(toRequestContext(tidless, "c", VICTIM).tenantId).toBe(VICTIM);
  });
  it("NODE_ENV=test keeps the header fallback (test harness)", () => {
    env("test");
    expect(toRequestContext(tidless, "c", VICTIM).tenantId).toBe(VICTIM);
  });
  it.each(["production", "staging", "uat", ""])("NODE_ENV=%j + opt-in flag: still rejected", (n) => {
    env(n, "true");
    expect(toRequestContext(tidless, "c", VICTIM).tenantId).toBe("");
  });
  it.each([undefined, "true"])("signed tid wins and forged header ignored (flag=%s)", (flag) => {
    env("development", flag);
    expect(toRequestContext({ ...(tidless as object), tid: OWN } as never, "c", VICTIM).tenantId).toBe(OWN);
  });
  it("round-trip HS256 token with tid ignores header even when opted in", () => {
    env("development", "true");
    const secret = randomBytes(24).toString("hex");
    const tok = signToken({ sub: "u", tid: OWN, roles: [], sid: "s" } as never, secret);
    expect(toRequestContext(verifyToken(tok, secret), "c", VICTIM).tenantId).toBe(OWN);
  });
});
