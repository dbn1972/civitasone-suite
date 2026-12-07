/**
 * DEF-06: the audit hash chain is verified on demand (GET /v1/audit/chain/verify, role-gated)
 * and on a schedule (runChainVerification), and a mismatch is logged at error AND alerted.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import { getCapturedErrorCountByService, resetCapturedErrors, getScheduledJobRunCount, withScheduledJobMetrics, resetScheduledJobMetrics } from "@civitasone/observability";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { writeEvent } from "../src/modules/events/repo.js";
import { runChainVerification, listChainTenantIds, CHAIN_JOB } from "../src/modules/events/chain-verify.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const tok = (roles: string[], tid: string) => signToken({ sub: randomUUID(), tid, roles, sid: "s1" }, SECRET, 3600);

const GOOD = randomUUID();
const BAD = randomUUID();
const ACTOR = randomUUID();
let app: FastifyInstance;

async function seed(tenant: string): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await runWithTenant(tenant, () => writeEvent(tenant, ACTOR, `def06.t${i}`, "thing", `r${i}`, "info", { i }, `c${i}`));
  }
}

beforeAll(async () => {
  app = await buildApp();
  await seed(GOOD);
  await seed(BAD);
  // Tamper one stored payload. The table is append-only for the service role (trigger AUD-1), so the
  // fixture simulates a privileged out-of-band edit: superuser connection, user triggers off for this tx.
  // Override with DEF06_ADMIN_DATABASE_URL; default = the bootstrap superuser on the same host/db.
  const u = new URL(process.env.DATABASE_URL!);
  u.username = "civitas";
  u.password = "civitas_test";
  const admin = postgres(process.env.DEF06_ADMIN_DATABASE_URL ?? u.toString(), { max: 1 });
  try {
    await admin.begin(async (t) => {
      await t`SET LOCAL session_replication_role = replica`;
      await t`UPDATE events.events SET payload = '{"i": 999}'::jsonb WHERE tenant_id = ${BAD} AND type = 'def06.t1'`;
    });
  } finally {
    await admin.end();
  }
});

afterAll(async () => {
  await app.close();
  await sqlClient.end();
});

describe("DEF-06 GET /v1/audit/chain/verify", () => {
  it("401 without a token", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/audit/chain/verify" })).statusCode).toBe(401);
  });

  it("403 for a non-admin role (incl. audit_officer)", async () => {
    for (const role of ["employee", "audit_officer"]) {
      const res = await app.inject({ method: "GET", url: "/v1/audit/chain/verify", headers: { authorization: `Bearer ${tok([role], GOOD)}` } });
      expect(res.statusCode).toBe(403);
    }
  });

  it("verifies an untouched chain", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/audit/chain/verify", headers: { authorization: `Bearer ${tok(["audit_admin"], GOOD)}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ tenantId: GOOD, status: "verified", ok: true, checked: 3, linkBreaks: [], hashMismatches: [] });
  });

  it("reports a tampered row as a mismatch", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/audit/chain/verify", headers: { authorization: `Bearer ${tok(["platform_admin"], BAD)}` } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe("mismatch");
    expect(body.ok).toBe(false);
    expect(body.hashMismatches).toHaveLength(1);
  });
});

describe("DEF-06 scheduled verification", () => {
  it("enumerates tenants across RLS and alerts + fails the job metric on a tampered chain", async () => {
    resetCapturedErrors();
    resetScheduledJobMetrics();
    const ids = await listChainTenantIds();
    expect(ids).toEqual(expect.arrayContaining([GOOD, BAD]));

    const log = { info: vi.fn(), error: vi.fn() };
    const before = getCapturedErrorCountByService("audit-service");
    await expect(withScheduledJobMetrics(CHAIN_JOB, () => runChainVerification(log))).rejects.toThrow(/audit_hash_chain_verification_failure/);

    expect(getCapturedErrorCountByService("audit-service") - before).toBeGreaterThanOrEqual(1);
    expect(getScheduledJobRunCount(CHAIN_JOB, "failure")).toBe(1);
    const errCall = log.error.mock.calls.find(([o]) => (o as { tenantId?: string }).tenantId === BAD);
    expect(errCall).toBeTruthy();
    expect((errCall![0] as { alert: string }).alert).toBe("audit_hash_chain_verification_failure");
    // the intact tenant is not alerted
    expect(log.error.mock.calls.some(([o]) => (o as { tenantId?: string }).tenantId === GOOD)).toBe(false);
  });
});
