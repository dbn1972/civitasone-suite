/**
 * GAP-PROJECTS-DPR-TRACKING-01 / GAP-PROJECTS-ESCALATIONS-02 — route-level
 * authz for the new workflow endpoints. DB-backed (buildApp + app.inject
 * against the test Postgres): proves the server enforces authentication (401)
 * and role authorization (403) and validation (400) — i.e. the controls are
 * NOT UI-only. An authorised reviewer is accepted (202 Accepted, CQRS) for a
 * real DPR in the required source status; since DEF-56 an unknown DPR is a
 * synchronous 404 DPR_NOT_FOUND (authz still runs first).
 */
import { describe, it, expect, afterAll } from "vitest";
import { signToken } from "@civitasone/auth";
import { randomUUID } from "node:crypto";
import { withTenantScope } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { projectDprs } from "../src/modules/progress/schema.js";
import { buildApp } from "../src/app.js";

const SECRET = process.env.JWT_SECRET as string;
const TENANT = "aa110001-1111-4000-8000-000000a10001";
const ACTOR = "aa11aaaa-1111-4000-8000-000000a1000a";

function token(roles: string[]): string {
  return signToken({ sub: ACTOR, tid: TENANT, roles, sid: "sess-proj" }, SECRET, 3600);
}
const PROJECT = randomUUID();
const DPR = randomUUID();

afterAll(async () => { await sqlClient.end(); });

describe("PATCH /v1/projects/:id/dpr/:dprId/transition — authz (GAP-PROJECTS-DPR-TRACKING-01)", () => {
  it("401 without a token", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "PATCH", url: `/v1/projects/${PROJECT}/dpr/${DPR}/transition`, payload: { action: "review" } });
    await app.close();
    expect(res.statusCode).toBe(401);
  });

  it("403 for a plain project_officer (submitter cannot review/approve)", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "PATCH", url: `/v1/projects/${PROJECT}/dpr/${DPR}/transition`,
      headers: { authorization: `Bearer ${token(["project_officer"])}` },
      payload: { action: "approve" },
    });
    await app.close();
    expect(res.statusCode).toBe(403);
  });

  it("400 when a return carries no reason, for an authorised reviewer", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "PATCH", url: `/v1/projects/${PROJECT}/dpr/${DPR}/transition`,
      headers: { authorization: `Bearer ${token(["project_manager"])}` },
      payload: { action: "return" },
    });
    await app.close();
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("REASON_REQUIRED");
  });

  it("404 DPR_NOT_FOUND for an authorised reviewer on an unknown DPR (authz passes first)", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "PATCH", url: `/v1/projects/${PROJECT}/dpr/${randomUUID()}/transition`,
      headers: { authorization: `Bearer ${token(["project_manager"])}` },
      payload: { action: "review" },
    });
    await app.close();
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("DPR_NOT_FOUND");
  });

  it("202 for an authorised reviewer on a seeded DPR in the required source status (command accepted)", async () => {
    // DPR_TRANSITIONS.review.from === "submitted". Random ids on a per-run disposable DB; no cross-test coupling.
    const dprId = randomUUID();
    await withTenantScope(db as never, TENANT, async (tx: { insert: (t: unknown) => { values: (v: unknown) => Promise<unknown> } }) => {
      await tx.insert(projectDprs).values({
        id: dprId, projectId: PROJECT, tenantId: TENANT, dprNo: `DPR-RBAC-${dprId.slice(0, 8)}`, dprDate: "2026-10-01",
        status: "submitted", content: {}, submittedBy: ACTOR, createdBy: ACTOR, updatedBy: ACTOR,
      });
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "PATCH", url: `/v1/projects/${PROJECT}/dpr/${dprId}/transition`,
      headers: { authorization: `Bearer ${token(["project_manager"])}` },
      payload: { action: "review" },
    });
    await app.close();
    expect(res.statusCode).toBe(202);
  });
});

describe("POST /v1/projects/:id/escalation/* — authz (GAP-PROJECTS-ESCALATIONS-02)", () => {
  it("401 without a token", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "POST", url: `/v1/projects/${PROJECT}/escalation/acknowledge`, payload: {} });
    await app.close();
    expect(res.statusCode).toBe(401);
  });

  it("403 for a plain project_officer", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "POST", url: `/v1/projects/${PROJECT}/escalation/clear`,
      headers: { authorization: `Bearer ${token(["project_officer"])}` },
      payload: { reason: "done" },
    });
    await app.close();
    expect(res.statusCode).toBe(403);
  });

  it("400 when clear carries no reason, for an authorised actor", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "POST", url: `/v1/projects/${PROJECT}/escalation/clear`,
      headers: { authorization: `Bearer ${token(["project_manager"])}` },
      payload: {},
    });
    await app.close();
    expect(res.statusCode).toBe(400);
  });

  // UAT W6-A: PROJECT is a random id, so an authorised actor now passes authz and
  // reaches the existence check (404) instead of a 202 for a project that does not
  // exist. The 202 path on a real project is in uat-w6a-accept-nonexistent.test.ts.
  it("an authorised actor passes authz (404 for an unknown project, not 401/403)", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "POST", url: `/v1/projects/${PROJECT}/escalation/acknowledge`,
      headers: { authorization: `Bearer ${token(["project_manager"])}` },
      payload: { severity: "blocked", issue: "Critical blocker" },
    });
    await app.close();
    expect(res.statusCode).toBe(404);
  });
});
