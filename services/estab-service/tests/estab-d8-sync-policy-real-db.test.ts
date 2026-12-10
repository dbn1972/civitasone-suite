/**
 * EST-D8 — policy failures that the consumer used to reject asynchronously are now synchronous 4xx
 * at the route: e-sign while disabled / method not allowed, and closing a file with no record category.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { estabFiles } from "../src/modules/files/schema.js";
import { estabFileRecord } from "../src/modules/records/schema.js";
import { estabSignConfig } from "../src/modules/esign/schema.js";

const SECRET = process.env.JWT_SECRET as string;
const TENANT = "c0ff33aa-0000-4000-8000-0000000d0801";
const ACTOR = "c0ff33aa-0000-4000-8000-0000000d08a1";
const FILE_NO_CAT = randomUUID();
const FILE_CAT = randomUUID();
const hdr = () => ({
  authorization: `Bearer ${signToken({ sub: ACTOR, tid: TENANT, roles: ["estab_officer"], sid: "s-d8" }, SECRET, 3600)}`,
  "x-tenant-id": TENANT,
});
async function setConfig(mode: string, methods: string[]) {
  await runWithTenant(TENANT, () => db.transaction((tx) =>
    tx.insert(estabSignConfig).values({ tenantId: TENANT, mode, allowedMethods: methods, updatedBy: ACTOR })
      .onConflictDoUpdate({ target: estabSignConfig.tenantId, set: { mode, allowedMethods: methods } })));
}

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp();
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    for (const id of [FILE_NO_CAT, FILE_CAT]) {
      await tx.insert(estabFiles).values({ id, tenantId: TENANT, fileNo: `D8/${id.slice(0, 8)}`, subject: "s", dept: "ADMIN", currentWith: ACTOR, status: "active", createdBy: ACTOR, updatedBy: ACTOR });
    }
    await tx.insert(estabFileRecord).values({ tenantId: TENANT, fileId: FILE_CAT, recordCategory: "B", createdBy: ACTOR });
  }));
});
afterAll(async () => {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.delete(estabSignConfig).where(eq(estabSignConfig.tenantId, TENANT));
    await tx.delete(estabFileRecord).where(eq(estabFileRecord.tenantId, TENANT));
    await tx.delete(estabFiles).where(eq(estabFiles.tenantId, TENANT));
  })).catch(() => undefined);
  await app.close();
  await sqlClient.end();
});

const sign = (method: string) => app.inject({
  method: "POST", url: "/v1/estab/esign/sign", headers: hdr(),
  payload: { subjectType: "noting", subjectId: randomUUID(), method },
});

describe("EST-D8 — e-sign policy is a synchronous 4xx", () => {
  it("disabled tenant: 409 SIGNING_DISABLED, nothing published", async () => {
    await setConfig("disabled", ["aadhaar_esign", "dsc"]);
    const spy = vi.spyOn(queue, "publish");
    const res = await sign("dsc");
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("SIGNING_DISABLED");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it("method not allowed: 422 METHOD_NOT_ALLOWED", async () => {
    await setConfig("optional", ["dsc"]);
    const res = await sign("aadhaar_esign");
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("METHOD_NOT_ALLOWED");
  });
  it("enabled + allowed method: still 202", async () => {
    await setConfig("optional", ["dsc"]);
    const spy = vi.spyOn(queue, "publish").mockResolvedValue(undefined as never);
    const res = await sign("dsc");
    expect(res.statusCode).toBe(202);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe("EST-D8 — closing needs a record category (synchronous 409)", () => {
  it("no record category: 409 RECORD_CATEGORY_REQUIRED, nothing published", async () => {
    const spy = vi.spyOn(queue, "publish");
    const res = await app.inject({ method: "PATCH", url: `/v1/estab/files/${FILE_NO_CAT}/close`, headers: hdr(), payload: {} });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("RECORD_CATEGORY_REQUIRED");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it("with a record category: 202", async () => {
    const spy = vi.spyOn(queue, "publish").mockResolvedValue(undefined as never);
    const res = await app.inject({ method: "PATCH", url: `/v1/estab/files/${FILE_CAT}/close`, headers: hdr(), payload: {} });
    expect(res.statusCode).toBe(202);
    spy.mockRestore();
  });
});
