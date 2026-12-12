/**
 * DEF-64 (file bytes persisted under a server-generated key + ownership-checked download) and DEF-47 (malware scan
 * gate before the record exists). Ports faked; the ACL query layer is stubbed for the download route.
 */
import { randomUUID } from "node:crypto";
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import { signToken } from "@civitasone/auth";

const getFileMock = vi.fn();
vi.mock("../src/modules/files/queries.js", async (orig) => ({ ...(await orig<object>()), getFile: (...a: unknown[]) => getFileMock(...a) }));

import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue as appQueue } from "../src/shared/infra.js";
import { setFilePorts, resetFilePorts, type ScanVerdict } from "../src/modules/files/ports.js";

await appQueue.start();
const app = await buildApp();
afterAll(async () => { await app.close(); await sqlClient.end(); });

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const as = (tid: string, sub: string) => ({ authorization: `Bearer ${signToken({ sub, tid, roles: ["document_user"], sid: "s-def64" }, SECRET)}`, "x-tenant-id": tid });

const objects = new Map<string, Buffer>();
let verdict: ScanVerdict = "clean";
const scanned: string[] = [];
beforeEach(() => {
  objects.clear(); scanned.length = 0; verdict = "clean"; getFileMock.mockReset();
  setFilePorts({
    store: { put: async (k, b) => { objects.set(k, b); }, get: async (k) => { const b = objects.get(k); if (!b) throw new Error("NoSuchKey"); return b; }, del: async (k) => { objects.delete(k); } },
    scanner: { scan: async (b) => { scanned.push(b.toString()); return verdict; } },
  });
});
afterAll(() => resetFilePorts());

const upload = (tid: string, me: string, payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url: "/v1/documents/files", headers: as(tid, me), payload });

describe("DEF-64 persistence", () => {
  it("stores the bytes under a server-generated key and ignores a client storageKey", async () => {
    const tid = randomUUID(); const me = randomUUID();
    const res = await upload(tid, me, { name: "a.pdf", content: Buffer.from("hello bytes").toString("base64"), storageKey: `uploads/${tid}/document/${me}/evil.pdf` });
    expect(res.statusCode).toBe(202);
    const id = res.json().id as string;
    expect([...objects.keys()]).toEqual([`document/${tid}/${id}`]);
    expect(objects.get(`document/${tid}/${id}`)!.toString()).toBe("hello bytes");
  });
  it("rejects non-base64 content", async () => {
    const res = await upload(randomUUID(), randomUUID(), { name: "a.pdf", content: "not*base64!" });
    expect(res.statusCode).toBe(400);
    expect(objects.size).toBe(0);
  });
});

describe("DEF-47 scan gate", () => {
  it("infected content is rejected (422) and nothing is stored", async () => {
    verdict = "infected";
    const res = await upload(randomUUID(), randomUUID(), { name: "a.pdf", content: Buffer.from("EICAR").toString("base64") });
    expect(res.statusCode).toBe(422);
    expect(res.json().error?.code ?? res.json().code).toBe("MALWARE_DETECTED");
    expect(scanned).toEqual(["EICAR"]);
    expect(objects.size).toBe(0);
  });
  it("scanner error fails closed (503) and nothing is stored", async () => {
    verdict = "error";
    const res = await upload(randomUUID(), randomUUID(), { name: "a.pdf", content: Buffer.from("x").toString("base64") });
    expect(res.statusCode).toBe(503);
    expect(objects.size).toBe(0);
  });
  it("presign-flow object is fetched and scanned; infected is deleted and rejected", async () => {
    const tid = randomUUID(); const me = randomUUID();
    const key = `uploads/${tid}/document/${me}/${randomUUID()}.pdf`;
    objects.set(key, Buffer.from("payload"));
    verdict = "infected";
    expect((await upload(tid, me, { name: "a.pdf", storageKey: key })).statusCode).toBe(422);
    expect(objects.has(key)).toBe(false);
    objects.set(key, Buffer.from("payload")); verdict = "clean";
    expect((await upload(tid, me, { name: "a.pdf", storageKey: key })).statusCode).toBe(202);
    expect((await upload(tid, me, { name: "a.pdf", storageKey: `uploads/${tid}/document/${me}/missing.pdf` })).statusCode).toBe(400);
  });
});

describe("DEF-64 download", () => {
  const fileRow = (tid: string, over: Record<string, unknown> = {}) => ({ id: randomUUID(), tenantId: tid, name: "a b.pdf", mimeType: "application/pdf", status: "active", storageKey: null, ...over });
  it("serves the bytes when the ACL layer returns the file", async () => {
    const tid = randomUUID(); const f = fileRow(tid); f.storageKey = `document/${tid}/${f.id}`;
    objects.set(f.storageKey, Buffer.from("PDFDATA"));
    getFileMock.mockResolvedValue(f);
    const res = await app.inject({ method: "GET", url: `/v1/documents/files/${f.id}/download`, headers: as(tid, randomUUID()) });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("PDFDATA");
    expect(res.headers["content-disposition"]).toContain("attachment");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
  it("404s when the caller cannot read the file (ownership/ACL)", async () => {
    getFileMock.mockResolvedValue(null);
    const res = await app.inject({ method: "GET", url: `/v1/documents/files/${randomUUID()}/download`, headers: as(randomUUID(), randomUUID()) });
    expect(res.statusCode).toBe(404);
  });
  it("404s for a row whose key is outside the caller tenant, or has no key", async () => {
    const tid = randomUUID();
    getFileMock.mockResolvedValue(fileRow(tid, { storageKey: `document/${randomUUID()}/x` }));
    expect((await app.inject({ method: "GET", url: `/v1/documents/files/${randomUUID()}/download`, headers: as(tid, randomUUID()) })).statusCode).toBe(404);
    getFileMock.mockResolvedValue(fileRow(tid));
    expect((await app.inject({ method: "GET", url: `/v1/documents/files/${randomUUID()}/download`, headers: as(tid, randomUUID()) })).statusCode).toBe(404);
  });
});
