/**
 * DEF-23: the step-up token must be persisted (hash only, short TTL, RLS) and VALIDATED at guarded routes.
 * Guarded here: POST /identity/gov/bbps/pay-bill (also generate-irn / generate-eway / aadhaar otp-verify).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { registeredDevices, stepUpTokens } from "../src/modules/devices/schema.js";
import { hashTrustToken, mintTrustToken } from "../src/modules/devices/repo.js";

process.env.DEVICE_TRUST_SECRET ??= randomBytes(32).toString("hex");
const JWT = process.env.JWT_SECRET as string;
const T = randomUUID();
const OTHER_T = randomUUID();
const USER = randomUUID();
const OTHER_USER = randomUUID();
const DEVICE = randomUUID();
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const bearer = (user = USER, tid = T) => ({ authorization: `Bearer ${signToken({ sub: user, tid, roles: ["identity_admin"], sid: `s-${randomUUID()}` } as never, JWT, 3600)}` });
const PAY = { billerId: "ELEC001", amountMinor: 1000, paymentMode: "upi" };

let app: FastifyInstance;
let trust: string;

beforeAll(async () => {
  app = await buildApp();
  trust = mintTrustToken(DEVICE, USER);
  await runWithTenant(T, () => db.transaction((tx) => tx.insert(registeredDevices).values({
    id: DEVICE, tenantId: T, userId: USER, platform: "android", label: "def23", fingerprint: `sha256:${randomUUID()}`,
    trustTokenHash: hashTrustToken(trust), trustLevel: "recognized", createdBy: USER, updatedBy: USER,
  })));
});
afterAll(async () => {
  await runWithTenant(T, () => db.transaction(async (tx) => {
    await tx.delete(stepUpTokens).where(eq(stepUpTokens.tenantId, T));
    await tx.delete(registeredDevices).where(eq(registeredDevices.tenantId, T));
  }));
  await app.close();
  await sqlClient.end();
});

async function stepUp(): Promise<string> {
  const r = await app.inject({ method: "POST", url: "/v1/devices/step-up", headers: { ...bearer(), "x-device-id": DEVICE, "x-device-trust-token": trust } });
  expect(r.statusCode).toBe(200);
  return (r.json() as { stepUpToken: string }).stepUpToken;
}
const pay = (headers: Record<string, string>) => app.inject({ method: "POST", url: "/identity/gov/bbps/pay-bill", headers: { "x-device-id": DEVICE, ...headers }, payload: PAY });

describe("DEF-23: step-up token persisted + validated", () => {
  it("issues a token that is stored HASHED with a short TTL", async () => {
    const token = await stepUp();
    const rows = await runWithTenant(T, () => db.transaction((tx) => tx.select().from(stepUpTokens).where(eq(stepUpTokens.tokenHash, sha(token)))));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.userId).toBe(USER);
    expect(JSON.stringify(rows[0])).not.toContain(token);
    const ttl = rows[0]!.expiresAt.getTime() - rows[0]!.createdAt.getTime();
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(5 * 60 * 1000);
  });

  it("guarded route REJECTS a missing step-up token (401 STEP_UP_REQUIRED)", async () => {
    const r = await pay(bearer());
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe("STEP_UP_REQUIRED");
  });

  it("guarded route REJECTS a well-formed but never-issued UUID (the old forwarded-only behaviour)", async () => {
    const r = await pay({ ...bearer(), "x-step-up-token": randomUUID() });
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe("STEP_UP_REQUIRED");
  });

  it("guarded route ACCEPTS a real issued token (passes the step-up gate; then fails closed on config, not on step-up)", async () => {
    const token = await stepUp();
    const r = await pay({ ...bearer(), "x-step-up-token": token });
    expect(r.statusCode).not.toBe(401);
    expect([503, 202, 200]).toContain(r.statusCode);
  });

  it("REJECTS a token presented from a different device, or with no x-device-id", async () => {
    const token = await stepUp();
    const other = await pay({ ...bearer(), "x-step-up-token": token, "x-device-id": randomUUID() });
    expect(other.statusCode).toBe(401);
    const bad = await pay({ ...bearer(), "x-step-up-token": token, "x-device-id": "not-a-uuid" });
    expect(bad.statusCode).toBe(401);
    const noDev = await app.inject({ method: "POST", url: "/identity/gov/bbps/pay-bill", headers: { ...bearer(), "x-step-up-token": token }, payload: PAY });
    expect(noDev.statusCode).toBe(401);
  });

  it("issuing a new token reaps the user's expired tokens", async () => {
    const stale = randomUUID();
    const past = Date.now() - 60_000;
    await runWithTenant(T, () => db.transaction((tx) => tx.insert(stepUpTokens).values({
      id: randomUUID(), tenantId: T, userId: USER, deviceId: DEVICE, tokenHash: sha(stale), createdAt: new Date(past - 300_000), expiresAt: new Date(past),
    })));
    await stepUp();
    const rows = await runWithTenant(T, () => db.transaction((tx) => tx.select().from(stepUpTokens).where(eq(stepUpTokens.tokenHash, sha(stale)))));
    expect(rows).toHaveLength(0);
  });

  it("REJECTS an expired token", async () => {
    const token = randomUUID();
    const past = Date.now() - 60_000;
    await runWithTenant(T, () => db.transaction((tx) => tx.insert(stepUpTokens).values({
      id: randomUUID(), tenantId: T, userId: USER, deviceId: DEVICE, tokenHash: sha(token), createdAt: new Date(past - 300_000), expiresAt: new Date(past),
    })));
    const r = await pay({ ...bearer(), "x-step-up-token": token });
    expect(r.statusCode).toBe(401);
  });

  it("REJECTS a token issued to another user of the same tenant", async () => {
    const token = await stepUp();
    const r = await pay({ ...bearer(OTHER_USER), "x-step-up-token": token });
    expect(r.statusCode).toBe(401);
  });

  it("REJECTS a token presented under another tenant (RLS + tenant binding)", async () => {
    const token = await stepUp();
    const r = await pay({ ...bearer(USER, OTHER_T), "x-step-up-token": token });
    expect(r.statusCode).toBe(401);
  });

  it("step-up with a bad device trust token still 403s and stores nothing", async () => {
    const before = await runWithTenant(T, () => db.transaction((tx) => tx.select().from(stepUpTokens).where(eq(stepUpTokens.tenantId, T))));
    const r = await app.inject({ method: "POST", url: "/v1/devices/step-up", headers: { ...bearer(), "x-device-id": DEVICE, "x-device-trust-token": "wrong-token-value" } });
    expect(r.statusCode).toBe(403);
    const after = await runWithTenant(T, () => db.transaction((tx) => tx.select().from(stepUpTokens).where(eq(stepUpTokens.tenantId, T))));
    expect(after.length).toBe(before.length);
  });
});
