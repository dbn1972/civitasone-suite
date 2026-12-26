/**
 * TA1: GET /identity/sessions must be newest-first and support ?status=active,
 * so >50 historic (revoked/expired) rows never hide the live sessions.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";

const RUN_DB = process.env.DATABASE_URL ?? process.env.DB_URL;
const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "cccccccc-0000-4000-8000-0000000000c1";
const ADMIN = "a0000000-0000-4000-8000-0000000000c1";

// CI-GATED: DATABASE_URL, DB_URL — Gated on DATABASE_URL/DB_URL, which vitest.config.ts always provides under CI (REL-035) against the bootstrapped Postgres, so this suite RUNS in standard CI; the guard only sees the skipIf.
describe.skipIf(!RUN_DB)("GET /identity/sessions — newest-first + status=active (TA1)", () => {
  let app: FastifyInstance;
  let db: any;
  let sessions: any;
  let repo: typeof import("../src/modules/sessions/repo.js");
  const auth = () => ({
    authorization: `Bearer ${signToken({ sub: ADMIN, tid: TENANT, roles: ["tenant_admin"], sid: "5e551014-0000-4000-8000-00000000005e" } as never, SECRET)}`,
  });

  beforeAll(async () => {
    const { buildApp } = await import("../src/app.js");
    app = await buildApp();
    repo = await import("../src/modules/sessions/repo.js");
    ({ db } = await import("../src/shared/db.js"));
    ({ sessions } = await import("../src/modules/sessions/schema.js"));
    const old = Date.now() - 30 * 86_400_000;
    await runWithTenant(TENANT, () => db.transaction(async (tx: any) => {
      for (let i = 0; i < 60; i++) {
        await repo.insert(tx, {
          id: randomUUID(), tenantId: TENANT, userId: randomUUID(), ip: "10.0.0.1",
          status: i % 2 ? "revoked" : "expired", startedAt: new Date(old + i * 1000),
          lastActiveAt: new Date(old + i * 1000), expiresAt: new Date(old + 3600_000),
          createdBy: ADMIN, updatedBy: ADMIN, version: 1,
        });
      }
      // an "active" row past expiry must NOT count as active
      await repo.insert(tx, {
        id: randomUUID(), tenantId: TENANT, userId: randomUUID(), ip: "10.0.0.2",
        status: "active", expiresAt: new Date(Date.now() - 60_000),
        startedAt: new Date(old - 5000), lastActiveAt: new Date(old - 5000),
        createdBy: ADMIN, updatedBy: ADMIN, version: 1,
      });
      await repo.insert(tx, {
        id: "dddddddd-0000-4000-8000-0000000000d1", tenantId: TENANT, userId: randomUUID(), ip: "10.0.0.3",
        status: "active", expiresAt: new Date(Date.now() + 3600_000),
        startedAt: new Date(), lastActiveAt: new Date(),
        createdBy: ADMIN, updatedBy: ADMIN, version: 1,
      });
    }));
  });

  afterAll(async () => {
    await runWithTenant(TENANT, () => db.transaction((tx: any) => tx.delete(sessions).where(eq(sessions.tenantId, TENANT))));
    await app.close();
  });

  it("?status=active returns the one live session despite 60 older non-active rows", async () => {
    const res = await app.inject({ method: "GET", url: "/identity/sessions?status=active&limit=500", headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Array<{ id: string; status: string }>;
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ id: "dddddddd-0000-4000-8000-0000000000d1", status: "active" });
  });

  it("default list is newest-first so the live session is within the default 50", async () => {
    const res = await app.inject({ method: "GET", url: "/identity/sessions", headers: auth() });
    const body = res.json() as Array<{ id: string }>;
    expect(body).toHaveLength(50);
    expect(body[0]!.id).toBe("dddddddd-0000-4000-8000-0000000000d1");
  });

  it("rejects an unknown status filter", async () => {
    const res = await app.inject({ method: "GET", url: "/identity/sessions?status=bogus", headers: auth() });
    expect(res.statusCode).toBe(400);
  });
});
