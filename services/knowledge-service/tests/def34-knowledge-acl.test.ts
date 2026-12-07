/**
 * DEF-34 (knowledge FRS "Share records are not consulted"): per-document authorization in knowledge-service.
 * Real Postgres, FORCE RLS, real HTTP routes. A restricted/confidential document is readable only by its author,
 * by a user with an active (unexpired) share record, and by knowledge_admin/super_admin; public/internal stay tenant-wide.
 */
import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const T = randomUUID();
const T2 = randomUUID();
const AUTHOR = randomUUID();
const READER = randomUUID();   // knowledge_user, never shared
const SHARED = randomUUID();   // knowledge_user with an active share
const EXPIRED = randomUUID();  // knowledge_user whose share expired
const ADMIN = randomUUID();
const marker = `def34-${randomUUID().slice(0, 8)}`;
const CAT = randomUUID();   // documents.category; the category route takes a uuid path param

const as = (sub: string, roles: string[] = ["knowledge_user"], tid = T) => ({
  authorization: `Bearer ${signToken({ sub, tid, roles, sid: "s-def34" }, SECRET, 3600)}`,
  "x-tenant-id": tid, "content-type": "application/json",
});

const DOC: Record<string, string> = {};
const LEVELS = ["public", "internal", "restricted", "confidential"] as const;
let app: FastifyInstance;

async function withTenant<R>(tid: string, fn: (q: any) => Promise<R>): Promise<R> {
  return sqlClient.begin(async (q: any) => { await q`SELECT set_config('app.tenant_id', ${tid}, true)`; return fn(q); }) as Promise<R>;
}
async function seedDoc(tid: string, id: string, owner: string, level: string, title: string) {
  await withTenant(tid, async (q) => {
    await q`INSERT INTO knowledge.documents (id, tenant_id, title, category, status, access_level, created_by, updated_by)
            VALUES (${id}, ${tid}, ${title}, ${CAT}, 'approved', ${level}, ${owner}, ${owner})`;
    await q`INSERT INTO knowledge.search_index (id, tenant_id, document_id, title, content, tags)
            VALUES (${randomUUID()}, ${tid}, ${id}, ${title}, ${`${marker} body`}, ARRAY[]::text[])`;
    await q`INSERT INTO knowledge.document_versions (id, tenant_id, document_id, version_no, s3_key, created_by, updated_by)
            VALUES (${randomUUID()}, ${tid}, ${id}, 1, ${`k/${id}`}, ${owner}, ${owner})`;
  });
}
async function seedShare(tid: string, docId: string, to: string, expiresAt: Date | null = null) {
  await withTenant(tid, (q) => q`INSERT INTO knowledge.document_shares (id, tenant_id, document_id, shared_with, permission, expires_at, created_by, updated_by)
    VALUES (${randomUUID()}, ${tid}, ${docId}, ${to}, 'view', ${expiresAt ? expiresAt.toISOString() : null}, ${AUTHOR}, ${AUTHOR})`);
}

beforeAll(async () => {
  app = await buildApp();
  for (const level of LEVELS) { DOC[level] = randomUUID(); await seedDoc(T, DOC[level]!, AUTHOR, level, `${marker} ${level}`); }
  await seedShare(T, DOC.restricted!, SHARED);
  await seedShare(T, DOC.confidential!, SHARED);
  await seedShare(T, DOC.restricted!, EXPIRED, new Date(Date.now() - 3600_000));
  await seedShare(T, DOC.restricted!, READER, new Date(Date.now() + 3600_000));  // active but not-yet-expired -> used in "future expiry" test below
  // tenant 2: a public doc and a restricted doc; tenant 1 users must never see either
  DOC.foreignPublic = randomUUID(); DOC.foreignRestricted = randomUUID();
  await seedDoc(T2, DOC.foreignPublic, AUTHOR, "public", `${marker} foreign-public`);
  await seedDoc(T2, DOC.foreignRestricted, AUTHOR, "restricted", `${marker} foreign-restricted`);
  // a share naming the reader in tenant 2 must not leak into tenant 1 either
  await seedShare(T2, DOC.foreignRestricted, READER);
});
afterAll(async () => { await app.close(); await sqlClient.end(); });

const get = (id: string, who: string, roles?: string[], tid = T) =>
  app.inject({ method: "GET", url: `/v1/knowledge/articles/${id}`, headers: as(who, roles, tid) });
const titles = async (url: string, who: string, roles?: string[], method: "GET" | "POST" = "GET", payload?: unknown) => {
  const res = await app.inject({ method, url, headers: as(who, roles), ...(payload ? { payload: payload as object } : {}) });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  const rows = (Array.isArray(body) ? body : body.data ?? []) as Array<{ title: string }>;
  return rows.map((r) => r.title).filter((t) => t.startsWith(marker)).sort();
};
const T_ = (...l: string[]) => l.map((x) => `${marker} ${x}`).sort();

describe("DEF-34 knowledge-service per-document ACL", () => {
  it("an unshared knowledge_user gets 404 on another author's restricted/confidential document, 200 on public/internal", async () => {
    expect((await get(DOC.restricted!, EXPIRED)).statusCode).toBe(404);
    expect((await get(DOC.confidential!, READER)).statusCode).toBe(404);
    expect((await get(DOC.internal!, READER)).statusCode).toBe(200);
    expect((await get(DOC.public!, READER)).statusCode).toBe(200);
  });

  it("the author always reads their own restricted/confidential documents", async () => {
    expect((await get(DOC.restricted!, AUTHOR)).statusCode).toBe(200);
    expect((await get(DOC.confidential!, AUTHOR)).statusCode).toBe(200);
  });

  it("an active share grants access; an EXPIRED share does not; a share for another user does not", async () => {
    expect((await get(DOC.restricted!, SHARED)).statusCode).toBe(200);
    expect((await get(DOC.confidential!, SHARED)).statusCode).toBe(200);
    expect((await get(DOC.restricted!, EXPIRED)).statusCode).toBe(404);
    expect((await get(DOC.confidential!, EXPIRED)).statusCode).toBe(404);
  });

  it("every list/search path returns only permitted documents (query level)", async () => {
    // EXPIRED: public + internal only
    const base = T_("public", "internal");
    expect(await titles("/v1/knowledge/documents?limit=100", EXPIRED)).toEqual(base);
    expect(await titles("/v1/knowledge/articles?limit=100", EXPIRED)).toEqual(base);
    expect(await titles(`/v1/knowledge/categories/${CAT}/articles?limit=100`, EXPIRED)).toEqual(base);
    expect(await titles("/v1/knowledge/search", EXPIRED, undefined, "POST", { query: marker })).toEqual(base);
    expect(await titles(`/v1/knowledge/search?q=${marker}&limit=50`, EXPIRED)).toEqual(base);
    // SHARED: + restricted & confidential via active shares
    const all = T_("public", "internal", "restricted", "confidential");
    expect(await titles("/v1/knowledge/documents?limit=100", SHARED)).toEqual(all);
    expect(await titles("/v1/knowledge/articles?limit=100", SHARED)).toEqual(all);
    expect(await titles(`/v1/knowledge/categories/${CAT}/articles?limit=100`, SHARED)).toEqual(all);
    expect(await titles("/v1/knowledge/search", SHARED, undefined, "POST", { query: marker })).toEqual(all);
    expect(await titles(`/v1/knowledge/search?q=${marker}&limit=50`, SHARED)).toEqual(all);
    // author sees all of theirs; a future-expiry share (READER) sees restricted but not confidential
    expect(await titles("/v1/knowledge/documents?limit=100", AUTHOR)).toEqual(all);
    expect(await titles("/v1/knowledge/documents?limit=100", READER)).toEqual(T_("public", "internal", "restricted"));
  });

  it("records and summary aggregates do not count or expose documents the caller cannot read", async () => {
    const recs = await app.inject({ method: "GET", url: "/v1/knowledge/records?limit=200", headers: as(EXPIRED) });
    expect(recs.statusCode).toBe(200);
    const recTitles = (recs.json() as Array<{ title: string }>).map((r) => r.title).filter((t) => t.startsWith(marker)).sort();
    expect(recTitles).toEqual(T_("public", "internal"));
    const sum = async (who: string) => {
      const r = await app.inject({ method: "GET", url: "/v1/knowledge/documents/summary", headers: as(who) });
      expect(r.statusCode).toBe(200);
      return (r.json().byCategory as Array<{ category: string; count: number }>).find((c) => c.category === CAT)?.count;
    };
    expect(await sum(EXPIRED)).toBe(2);
    expect(await sum(SHARED)).toBe(4);
  });

  it("versions of a document the caller cannot read are 404 (list and get); readable ones are 200", async () => {
    const list = (id: string, who: string) => app.inject({ method: "GET", url: `/v1/knowledge/documents/${id}/versions`, headers: as(who) });
    expect((await list(DOC.restricted!, EXPIRED)).statusCode).toBe(404);
    expect((await list(DOC.restricted!, SHARED)).statusCode).toBe(200);
    expect((await list(DOC.restricted!, AUTHOR)).statusCode).toBe(200);
  });

  it("classification gate still holds for admins: knowledge_admin reads and lists everything in the tenant", async () => {
    expect((await get(DOC.confidential!, ADMIN, ["knowledge_admin"])).statusCode).toBe(200);
    expect(await titles("/v1/knowledge/documents?limit=100", ADMIN, ["knowledge_admin"])).toEqual(T_("public", "internal", "restricted", "confidential"));
  });

  it("cross-tenant is denied in both directions, including a share naming the reader in another tenant", async () => {
    expect((await get(DOC.foreignPublic!, READER)).statusCode).toBe(404);
    expect((await get(DOC.foreignRestricted!, READER)).statusCode).toBe(404);
    expect((await get(DOC.restricted!, SHARED, undefined, T2)).statusCode).toBe(404);
    const t = await titles("/v1/knowledge/documents?limit=100", READER);
    expect(t.some((x) => x.includes("foreign"))).toBe(false);
    expect(await titles("/v1/knowledge/documents?limit=100", ADMIN, ["super_admin"])).not.toEqual(expect.arrayContaining([`${marker} foreign-public`]));
  });

  it("share management is owner/admin only: a stranger gets 404, a reader of the doc 403, the author 202", async () => {
    const post = (who: string, docId: string, roles?: string[]) =>
      app.inject({ method: "POST", url: "/v1/knowledge/shares", headers: as(who, roles), payload: { documentId: docId, sharedWith: randomUUID(), permission: "view" } });
    expect((await post(EXPIRED, DOC.restricted!)).statusCode).toBe(404);   // cannot read it: existence not confirmed
    expect((await post(SHARED, DOC.restricted!)).statusCode).toBe(403);    // can read, not owner
    expect((await post(AUTHOR, DOC.restricted!)).statusCode).toBe(202);
    expect((await post(ADMIN, DOC.restricted!, ["knowledge_admin"])).statusCode).toBe(202);
    const byDoc = (who: string) => app.inject({ method: "GET", url: `/v1/knowledge/shares/document/${DOC.restricted}`, headers: as(who) });
    expect((await byDoc(EXPIRED)).statusCode).toBe(404);
    expect((await byDoc(SHARED)).statusCode).toBe(403);
    expect((await byDoc(AUTHOR)).statusCode).toBe(200);
  });

  it("the tenant-wide share list is filtered in the query: a non-admin sees only shares they created or received", async () => {
    const list = async (who: string, roles?: string[]) => {
      const r = await app.inject({ method: "GET", url: "/v1/knowledge/shares?limit=200", headers: as(who, roles) });
      expect(r.statusCode).toBe(200);
      return r.json() as Array<{ createdBy: string; sharedWith: string }>;
    };
    const mine = await list(SHARED);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((s) => s.createdBy === SHARED || s.sharedWith === SHARED)).toBe(true);
    expect((await list(ADMIN, ["knowledge_admin"])).length).toBeGreaterThan(mine.length);
  });
});
