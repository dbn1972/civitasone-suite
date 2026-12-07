/**
 * DEF-34 (G-DOC-05/06): per-file authorization in document-service. Real Postgres, real HTTP routes, no mocks.
 * Before: share records and per-file permission were never consulted - any tenant document_user could read any file.
 */
import { randomUUID } from "node:crypto";
import { describe, it, expect, afterAll } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue as appQueue } from "../src/shared/infra.js";
import { files } from "../src/modules/files/schema.js";
import { fileShares } from "../src/modules/sharing/schema.js";
import { registerFilesConsumers } from "../src/modules/files/consumer.js";
import { registerSharingConsumers } from "../src/modules/sharing/consumer.js";

registerFilesConsumers(appQueue);
registerSharingConsumers(appQueue);
await appQueue.start();
const app = await buildApp();

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TA = randomUUID();
const TB = randomUUID();
const OWNER = randomUUID();
const OTHER = randomUUID();   // plain document_user, never shared
const SHARED = randomUUID();  // document_user with a read share
const EDITOR = randomUUID();  // document_user with an edit share
const ADMIN = randomUUID();   // document_admin

const as = (tid: string, sub: string, roles: string[] = ["document_user"]) => ({
  authorization: `Bearer ${signToken({ sub, tid, roles, sid: "s-def34" }, SECRET)}`,
  "x-tenant-id": tid,
});

const ids = { restricted: randomUUID(), open: randomUUID(), confidential: randomUUID(), foreign: randomUUID() };

async function seedFile(tid: string, id: string, owner: string, name: string, classification: string) {
  await runWithTenant(tid, () => db.transaction((tx) =>
    tx.insert(files).values({ id, tenantId: tid, name, createdBy: owner, updatedBy: owner, classification })));
}
async function seedShare(tid: string, fileId: string, to: string, permission: string, revoked = false) {
  await runWithTenant(tid, () => db.transaction((tx) =>
    tx.insert(fileShares).values({ id: randomUUID(), tenantId: tid, fileId, sharedWith: to, permission, createdBy: OWNER, revokedAt: revoked ? new Date() : null })));
}

await seedFile(TA, ids.restricted, OWNER, "def34-secret-restricted.pdf", "restricted");
await seedFile(TA, ids.open, OWNER, "def34-open-notice.pdf", "open");
await seedFile(TA, ids.confidential, OWNER, "def34-secret-confidential.pdf", "confidential");
await seedFile(TB, ids.foreign, OWNER, "def34-secret-restricted-other-tenant.pdf", "open");
await seedShare(TA, ids.restricted, SHARED, "read");
await seedShare(TA, ids.restricted, EDITOR, "edit");
await seedShare(TA, ids.confidential, SHARED, "read");

afterAll(async () => {
  for (const t of [TA, TB]) {
    await runWithTenant(t, () => db.transaction(async (tx) => {
      await tx.delete(fileShares).where(eq(fileShares.tenantId, t));
      await tx.delete(files).where(eq(files.tenantId, t));
    }));
  }
  await app.close();
  await sqlClient.end();
});

const get = (tid: string, u: string, id: string, roles?: string[]) =>
  app.inject({ method: "GET", url: `/v1/documents/files/${id}`, headers: as(tid, u, roles) });
const listIds = async (tid: string, u: string, roles?: string[]) => {
  const r = await app.inject({ method: "GET", url: "/v1/documents/files?limit=500", headers: as(tid, u, roles) });
  expect(r.statusCode).toBe(200);
  return (r.json().data as { id: string }[]).map((f) => f.id);
};
const searchIds = async (tid: string, u: string, q: string, roles?: string[]) => {
  const r = await app.inject({ method: "POST", url: "/v1/documents/search", headers: as(tid, u, roles), payload: { query: q } });
  expect(r.statusCode).toBe(200);
  return (r.json().data as { id: string }[]).map((f) => f.id);
};

describe("DEF-34 document-service per-file ACL", () => {
  it("an unshared document_user gets 404 on another user's file metadata (restricted default)", async () => {
    const r = await get(TA, OTHER, ids.restricted);
    expect(r.statusCode).toBe(404);
    expect(r.body).not.toContain("def34-secret");
  });

  it("the owner always reads their file, whatever the classification", async () => {
    for (const id of [ids.restricted, ids.open, ids.confidential]) expect((await get(TA, OWNER, id)).statusCode).toBe(200);
  });

  it("a user with an active share reads it; a revoked share stops working", async () => {
    expect((await get(TA, SHARED, ids.restricted)).statusCode).toBe(200);
    await seedShare(TA, ids.open, OTHER, "read", true);
    const revokedFile = randomUUID();
    await seedFile(TA, revokedFile, OWNER, "def34-revoked.pdf", "restricted");
    await seedShare(TA, revokedFile, OTHER, "read", true);
    expect((await get(TA, OTHER, revokedFile)).statusCode).toBe(404);
  });

  it("list returns ONLY files the caller may read (query-level), with no ids of others leaking", async () => {
    const other = await listIds(TA, OTHER);
    expect(other).toContain(ids.open);
    expect(other).not.toContain(ids.restricted);
    expect(other).not.toContain(ids.confidential);
    const shared = await listIds(TA, SHARED);
    expect(shared).toEqual(expect.arrayContaining([ids.open, ids.restricted, ids.confidential]));
    expect(await listIds(TA, OWNER)).toEqual(expect.arrayContaining([ids.open, ids.restricted, ids.confidential]));
  });

  it("search returns only permitted files", async () => {
    expect(await searchIds(TA, OTHER, "def34-secret")).toEqual([]);
    expect(await searchIds(TA, SHARED, "def34-secret")).toEqual(expect.arrayContaining([ids.restricted, ids.confidential]));
    expect(await searchIds(TA, OTHER, "def34-open")).toEqual([ids.open]);
  });

  it("classification gates: open = tenant-wide; restricted = admins too; confidential = owner + share only (no admin override)", async () => {
    expect((await get(TA, OTHER, ids.open)).statusCode).toBe(200);
    expect((await get(TA, ADMIN, ids.restricted, ["document_admin"])).statusCode).toBe(200);
    expect((await get(TA, ADMIN, ids.confidential, ["document_admin"])).statusCode).toBe(404);
    expect(await listIds(TA, ADMIN, ["document_admin"])).not.toContain(ids.confidential);
    expect(await searchIds(TA, ADMIN, "def34-secret-confidential", ["document_admin"])).toEqual([]);
    expect((await get(TA, SHARED, ids.confidential)).statusCode).toBe(200);
  });

  it("cross-tenant is denied: tenant B cannot read tenant A's files and tenant A cannot read B's", async () => {
    expect((await get(TB, OWNER, ids.restricted)).statusCode).toBe(404);
    expect(await listIds(TB, OWNER)).not.toContain(ids.restricted);
    expect((await get(TA, OWNER, ids.foreign)).statusCode).toBe(404);
    expect(await listIds(TA, OWNER)).not.toContain(ids.foreign);
    // a super_admin of tenant A is still tenant-scoped
    expect((await get(TA, ADMIN, ids.foreign, ["super_admin"])).statusCode).toBe(404);
  });

  it("writes: unreadable -> 404, read-only share -> 403, edit share/owner -> 202", async () => {
    const tag = (u: string, id: string, roles?: string[]) =>
      app.inject({ method: "PATCH", url: `/v1/documents/files/${id}/tags`, headers: as(TA, u, roles), payload: { tags: ["x"] } });
    expect((await tag(OTHER, ids.restricted)).statusCode).toBe(404);
    expect((await tag(SHARED, ids.restricted)).statusCode).toBe(403);
    expect((await tag(EDITOR, ids.restricted)).statusCode).toBe(202);
    expect((await tag(OWNER, ids.restricted)).statusCode).toBe(202);
    const del = await app.inject({ method: "DELETE", url: `/v1/documents/files/${ids.restricted}`, headers: as(TA, OTHER) });
    expect(del.statusCode).toBe(404);
    const mv = await app.inject({ method: "PATCH", url: `/v1/documents/files/${ids.restricted}/move`, headers: as(TA, OTHER), payload: { folderId: null } });
    expect(mv.statusCode).toBe(404);
  });

  it("share management is owner/admin only and listing shares does not reveal a file to a stranger", async () => {
    const list = (u: string, roles?: string[]) =>
      app.inject({ method: "GET", url: `/v1/documents/files/${ids.restricted}/shares`, headers: as(TA, u, roles) });
    expect((await list(OTHER)).statusCode).toBe(404);
    expect((await list(SHARED)).statusCode).toBe(403);
    expect((await list(OWNER)).statusCode).toBe(200);
    const share = (u: string) => app.inject({ method: "POST", url: "/v1/documents/shares", headers: as(TA, u), payload: { fileId: ids.restricted, sharedWith: randomUUID(), permission: "read" } });
    expect((await share(OTHER)).statusCode).toBe(404);
    expect((await share(SHARED)).statusCode).toBe(403);
    expect((await share(OWNER)).statusCode).toBe(202);
  });

  it("end to end: upload (default restricted) -> stranger denied; owner shares -> stranger reads; revoke -> denied again; classify open -> tenant-wide", async () => {
    const up = await app.inject({ method: "POST", url: "/v1/documents/files", headers: as(TA, OWNER), payload: { name: "def34-e2e.pdf" } });
    expect(up.statusCode).toBe(202);
    const id = up.json().id as string;
    await appQueue.drain();
    expect((await get(TA, OWNER, id)).json()).toMatchObject({ classification: "restricted", createdBy: OWNER });
    expect((await get(TA, OTHER, id)).statusCode).toBe(404);

    const sh = await app.inject({ method: "POST", url: "/v1/documents/shares", headers: as(TA, OWNER), payload: { fileId: id, sharedWith: OTHER, permission: "read" } });
    expect(sh.statusCode).toBe(202);
    await appQueue.drain();
    expect((await get(TA, OTHER, id)).statusCode).toBe(200);
    expect(await listIds(TA, OTHER)).toContain(id);

    const rv = await app.inject({ method: "DELETE", url: `/v1/documents/shares/${sh.json().id}`, headers: as(TA, OWNER) });
    expect(rv.statusCode).toBe(202);
    await appQueue.drain();
    expect((await get(TA, OTHER, id)).statusCode).toBe(404);
    expect(await listIds(TA, OTHER)).not.toContain(id);

    expect((await app.inject({ method: "PATCH", url: `/v1/documents/files/${id}/classification`, headers: as(TA, OTHER), payload: { classification: "open" } })).statusCode).toBe(404);
    const cl = await app.inject({ method: "PATCH", url: `/v1/documents/files/${id}/classification`, headers: as(TA, OWNER), payload: { classification: "open" } });
    expect(cl.statusCode).toBe(202);
    await appQueue.drain();
    expect((await get(TA, OTHER, id)).statusCode).toBe(200);
    // an invalid classification is a 400, never stored
    expect((await app.inject({ method: "PATCH", url: `/v1/documents/files/${id}/classification`, headers: as(TA, OWNER), payload: { classification: "secret" } })).statusCode).toBe(400);
  });

  it("the DB rejects an unknown classification (CHECK)", async () => {
    await expect(seedFile(TA, randomUUID(), OWNER, "bad.pdf", "top-secret")).rejects.toThrow();
  });
});
