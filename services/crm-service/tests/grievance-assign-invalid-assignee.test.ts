/**
 * Grievance PATCH .../assign must verify the assignee is an ACTIVE user of the tenant
 * (mirrors service-requests): unknown/inactive -> 422 INVALID_ASSIGNEE and NO write;
 * identity unreachable -> 503 (fail closed); active -> 200.
 */
import { randomUUID } from "node:crypto";
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import { signToken } from "@civitasone/auth";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";

vi.mock("../src/shared/identity-client.js", () => ({ isActiveTenantUser: vi.fn() }));
import { isActiveTenantUser } from "../src/shared/identity-client.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = randomUUID();
const ACTOR = randomUUID();
const headers = () => ({
  authorization: `Bearer ${signToken({ sub: ACTOR, tid: TENANT, roles: ["crm_admin"], sid: "s" }, SECRET)}`,
  "x-tenant-id": TENANT,
});

afterAll(async () => {
  await sqlClient
    .begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT}, true)`;
      await tx`DELETE FROM crm.grievances WHERE tenant_id = ${TENANT}`.catch(() => {});
    })
    .catch(() => {});
  await sqlClient.end();
});
beforeEach(() => vi.mocked(isActiveTenantUser).mockReset());

async function create(app: Awaited<ReturnType<typeof buildApp>>): Promise<string> {
  const res = await app.inject({
    method: "POST", url: "/v1/crm/grievances", headers: headers(),
    payload: { subject: "Streetlight out", description: "Lamp 14 dark for a week", category: "Street Lighting", citizenName: "Asha Rao" },
  });
  expect(res.statusCode).toBe(201);
  return res.json().data.id as string;
}

describe("grievance assign validates the assignee", () => {
  it("422 INVALID_ASSIGNEE for a nonexistent user and does not write", async () => {
    const app = await buildApp();
    const id = await create(app);
    vi.mocked(isActiveTenantUser).mockResolvedValue(false);
    const res = await app.inject({ method: "PATCH", url: `/v1/crm/grievances/${id}/assign`, headers: headers(), payload: { assignedTo: randomUUID() } });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("INVALID_ASSIGNEE");
    const detail = await app.inject({ method: "GET", url: `/v1/crm/grievances/${id}`, headers: headers() });
    expect(detail.json().data.assignedTo ?? null).toBeNull();
    await app.close();
  });

  it("503 when identity cannot verify (fail closed)", async () => {
    const app = await buildApp();
    const id = await create(app);
    vi.mocked(isActiveTenantUser).mockResolvedValue(undefined);
    const res = await app.inject({ method: "PATCH", url: `/v1/crm/grievances/${id}/assign`, headers: headers(), payload: { assignedTo: randomUUID() } });
    expect(res.statusCode).toBe(503);
    await app.close();
  });

  it("200 for an active user", async () => {
    const app = await buildApp();
    const id = await create(app);
    vi.mocked(isActiveTenantUser).mockResolvedValue(true);
    const res = await app.inject({ method: "PATCH", url: `/v1/crm/grievances/${id}/assign`, headers: headers(), payload: { assignedTo: randomUUID() } });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});
