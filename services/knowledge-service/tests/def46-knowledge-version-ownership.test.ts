/**
 * DEF-46 (knowledge FRS "Version and share routes need only a knowledge role; s3Key client-supplied").
 * Real Postgres, FORCE RLS, real HTTP routes.
 *  - Creating/restoring a version is owner (documents.created_by) / knowledge_admin / super_admin only.
 *    Share management already enforces the same rule (DEF-34, tests/def34-knowledge-acl.test.ts).
 *  - A version's s3Key is generated server-side; a client-supplied s3Key is ignored.
 */
import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { COMMANDS } from "../src/topics.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const T = randomUUID();
const T2 = randomUUID();
const OWNER = randomUUID();
const OTHER = randomUUID();
const ADMIN = randomUUID();
const CAT = randomUUID();
const DOC = randomUUID();         // tenant T, public, owned by OWNER
const DOC_RESTRICTED = randomUUID();
const VER = randomUUID();
const VER_R = randomUUID();

const as = (sub: string, roles: string[] = ["knowledge_user"], tid = T) => ({
  authorization: `Bearer ${signToken({ sub, tid, roles, sid: "s-def46" }, SECRET, 3600)}`,
  "x-tenant-id": tid, "content-type": "application/json",
});

let app: FastifyInstance;
async function withTenant<R>(tid: string, fn: (q: any) => Promise<R>): Promise<R> {
  return sqlClient.begin(async (q: any) => { await q`SELECT set_config('app.tenant_id', ${tid}, true)`; return fn(q); }) as Promise<R>;
}
async function seed(id: string, level: string, ver: string) {
  await withTenant(T, async (q) => {
    await q`INSERT INTO knowledge.documents (id, tenant_id, title, category, status, access_level, created_by, updated_by)
            VALUES (${id}, ${T}, ${`def46 ${id}`}, ${CAT}, 'approved', ${level}, ${OWNER}, ${OWNER})`;
    await q`INSERT INTO knowledge.document_versions (id, tenant_id, document_id, version_no, s3_key, created_by, updated_by)
            VALUES (${ver}, ${T}, ${id}, 1, ${`k/${id}`}, ${OWNER}, ${OWNER})`;
  });
}

beforeAll(async () => {
  app = await buildApp();
  await seed(DOC, "public", VER);
  await seed(DOC_RESTRICTED, "restricted", VER_R);
});
afterAll(async () => { await app.close(); await sqlClient.end(); });

const create = (who: string, roles: string[] | undefined, doc: string, payload: object = { changeNote: "n" }, tid = T) =>
  app.inject({ method: "POST", url: `/v1/knowledge/documents/${doc}/versions`, headers: as(who, roles, tid), payload });
const restore = (who: string, roles: string[] | undefined, doc: string, ver: string, tid = T) =>
  app.inject({ method: "POST", url: `/v1/knowledge/documents/${doc}/versions/${ver}/restore`, headers: as(who, roles, tid), payload: {} });

describe("DEF-46 knowledge version ownership", () => {
  it("a non-owner knowledge_user is refused (403) on create and restore of a readable document", async () => {
    expect((await create(OTHER, undefined, DOC)).statusCode).toBe(403);
    expect((await restore(OTHER, undefined, DOC, VER)).statusCode).toBe(403);
  });

  it("a non-owner gets 404 (existence not confirmed) on a document above their clearance", async () => {
    expect((await create(OTHER, undefined, DOC_RESTRICTED)).statusCode).toBe(404);
    expect((await restore(OTHER, undefined, DOC_RESTRICTED, VER_R)).statusCode).toBe(404);
  });

  it("another tenant's caller cannot act on the document (404), even as knowledge_admin", async () => {
    expect((await create(OWNER, undefined, DOC, { changeNote: "n" }, T2)).statusCode).toBe(404);
    expect((await restore(ADMIN, ["knowledge_admin"], DOC, VER, T2)).statusCode).toBe(404);
  });

  it("a cross-tenant knowledge_admin creating a version for a document absent from its tenant gets 404 and publishes nothing", async () => {
    const spy = vi.spyOn(queue, "publish");
    expect((await create(ADMIN, ["knowledge_admin"], DOC, { changeNote: "n" }, T2)).statusCode).toBe(404);
    expect((await create(ADMIN, ["super_admin"], randomUUID(), { changeNote: "n" })).statusCode).toBe(404);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("the owner and knowledge_admin / super_admin are accepted (202)", async () => {
    expect((await create(OWNER, undefined, DOC)).statusCode).toBe(202);
    expect((await restore(OWNER, undefined, DOC, VER)).statusCode).toBe(202);
    expect((await create(ADMIN, ["knowledge_admin"], DOC)).statusCode).toBe(202);
    expect((await restore(ADMIN, ["super_admin"], DOC, VER)).statusCode).toBe(202);
  });

  it("the refused caller's request publishes nothing", async () => {
    const spy = vi.spyOn(queue, "publish");
    await create(OTHER, undefined, DOC);
    await restore(OTHER, undefined, DOC, VER);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("DEF-46 server-generated s3Key", () => {
  it("ignores a client-supplied s3Key and publishes a tenant/document/version-scoped key", async () => {
    const spy = vi.spyOn(queue, "publish");
    const res = await create(OWNER, undefined, DOC, { s3Key: "tenants/other-tenant/secret.pdf", changeNote: "n" });
    expect(res.statusCode).toBe(202);
    const call = spy.mock.calls.find((c) => c[0] === COMMANDS.versionCreate)!;
    const payload = (call[1] as { payload: { id: string; s3Key: string } }).payload;
    expect(payload.s3Key).toBe(`knowledge/${T}/${DOC}/${payload.id}`);
    expect(payload.s3Key).not.toContain("other-tenant");
    expect(res.json().id).toBe(payload.id);
    spy.mockRestore();
  });
});
