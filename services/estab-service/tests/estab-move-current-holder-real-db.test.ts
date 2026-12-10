/**
 * EST-D3 — only the officer who currently holds a file may forward it; enforced synchronously at the
 * move route (409 NOT_CURRENT_HOLDER, nothing enqueued). Real database; the hrms actor->employee bridge
 * is stubbed, everything else is real.
 */
import { describe, it, expect, afterAll, vi } from "vitest";

const EMPLOYEE_OF = new Map<string, string>();
const hrmsDown = { on: false };
vi.mock("../src/shared/hrms-client.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/shared/hrms-client.js")>();
  return {
    ...orig,
    resolveActorEmployeeId: vi.fn(async (_t: string, actor: string) => {
      if (hrmsDown.on) throw new orig.HrmsUnavailableError("down");
      return EMPLOYEE_OF.get(actor) ?? null;
    }),
  };
});
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { estabFiles, estabFileMovements } from "../src/modules/files/schema.js";
import { queue as sharedQueue } from "../src/shared/infra.js";
import { COMMANDS } from "../src/topics.js";

const SECRET = process.env.JWT_SECRET as string;
const tenants: string[] = [];

function headers(tenant: string, actor: string, roles: string[]) {
  const token = signToken({ sub: actor, tid: tenant, roles, sid: "sess-d3" }, SECRET, 3600);
  return { authorization: `Bearer ${token}`, "x-tenant-id": tenant, "content-type": "application/json" };
}
async function seedFile(holder: string) {
  const tenant = randomUUID();
  tenants.push(tenant);
  const id = randomUUID();
  await runWithTenant(tenant, () => db.transaction((tx) => tx.insert(estabFiles).values({
    id, tenantId: tenant, fileNo: `D3/${id.slice(0, 8)}`, subject: "s", dept: "ADMIN",
    currentWith: holder, status: "active", createdBy: holder, updatedBy: holder,
  })));
  return { tenant, id };
}

afterAll(async () => {
  for (const tenant of tenants) {
    await runWithTenant(tenant, () => db.transaction(async (tx) => {
      await tx.delete(estabFileMovements).where(eq(estabFileMovements.tenantId, tenant));
      await tx.delete(estabFiles).where(eq(estabFiles.tenantId, tenant));
    }));
  }
  await sqlClient.end();
});

describe("EST-D3 — move needs the current holder", () => {
  it("a non-holder estab_officer is refused 409 NOT_CURRENT_HOLDER and nothing is enqueued", async () => {
    const holder = randomUUID(), stranger = randomUUID();
    const { tenant, id } = await seedFile(holder);
    const app = await buildApp();
    const publish = vi.spyOn(sharedQueue, "publish");
    const res = await app.inject({ method: "PATCH", url: `/v1/estab/files/${id}/move`, headers: headers(tenant, stranger, ["estab_officer"]), payload: { toOfficer: randomUUID() } });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("NOT_CURRENT_HOLDER");
    expect(publish.mock.calls.map((c) => c[0])).not.toContain(COMMANDS.fileMove);
    publish.mockRestore();
    await app.close();
  });

  it("the holder (identity-sub id space) may forward", async () => {
    const holder = randomUUID();
    const { tenant, id } = await seedFile(holder);
    const app = await buildApp();
    const res = await app.inject({ method: "PATCH", url: `/v1/estab/files/${id}/move`, headers: headers(tenant, holder, ["estab_officer"]), payload: { toOfficer: randomUUID() } });
    expect(res.statusCode).toBe(202);
    await app.close();
  });

  it("the holder stored as an hrms employee id (bridged) may forward", async () => {
    const employee = randomUUID(), actor = randomUUID();
    EMPLOYEE_OF.set(actor, employee);
    const { tenant, id } = await seedFile(employee);
    const app = await buildApp();
    const res = await app.inject({ method: "PATCH", url: `/v1/estab/files/${id}/move`, headers: headers(tenant, actor, ["estab_officer"]), payload: { toOfficer: randomUUID() } });
    expect(res.statusCode).toBe(202);
    await app.close();
  });

  it("fails closed (503) when hrms cannot confirm the caller's employee id", async () => {
    const holder = randomUUID(), other = randomUUID();
    const { tenant, id } = await seedFile(holder);
    const app = await buildApp();
    hrmsDown.on = true;
    const res = await app.inject({ method: "PATCH", url: `/v1/estab/files/${id}/move`, headers: headers(tenant, other, ["estab_officer"]), payload: { toOfficer: randomUUID() } });
    hrmsDown.on = false;
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe("HRMS_UNAVAILABLE");
    await app.close();
  });

  it("estab_admin keeps the administrative override", async () => {
    const holder = randomUUID(), admin = randomUUID();
    const { tenant, id } = await seedFile(holder);
    const app = await buildApp();
    const res = await app.inject({ method: "PATCH", url: `/v1/estab/files/${id}/move`, headers: headers(tenant, admin, ["estab_admin"]), payload: { toOfficer: randomUUID() } });
    expect(res.statusCode).toBe(202);
    await app.close();
  });

  it("an unknown file still falls through (not a 409)", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "PATCH", url: `/v1/estab/files/${randomUUID()}/move`, headers: headers(randomUUID(), randomUUID(), ["estab_officer"]), payload: { toOfficer: randomUUID() } });
    expect(res.statusCode).toBe(202);
    await app.close();
  });
});
