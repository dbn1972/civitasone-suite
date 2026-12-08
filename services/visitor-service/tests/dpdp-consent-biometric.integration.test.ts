/**
 * DEF-13 (consent_log must hold no cleartext phone; erasure covers it) and
 * DEF-22 (biometric photo deleted 24h after check-out, not before). Real DB, real workers.
 * DEF-01 erasure guarantees are re-asserted alongside (visit_requests PII purged, blind index dropped).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";

process.env.S3_BUCKET = "test-bucket";
const deleted: string[] = [];
vi.mock("../src/modules/document-scan/image-cleanup.js", () => ({
  deleteFromStorage: vi.fn(async (key: string) => {
    if (key.startsWith("fail/")) throw new Error("s3 down");
    deleted.push(key);
  }),
  startImageCleanupWorker: vi.fn(),
  stopImageCleanupWorker: vi.fn(),
}));

import { db, scopedRead, sqlClient } from "../src/shared/db.js";
import { scannerDb } from "../src/shared/scanner-db.js";
import { logConsent } from "../src/modules/dpdp/consent.js";
import { consentLog } from "../src/modules/dpdp/schema.js";
import { processPurgeCycle, PURGED_SENTINEL } from "../src/modules/dpdp/purge-worker.js";
import { processBiometricPhotoPurge } from "../src/modules/dpdp/biometric-photo-purge.js";
import { phoneLookup } from "../src/modules/visit-request/phone-lookup.js";
import { visitRequests } from "../src/modules/visit-request/schema.js";
import { digitalPasses } from "../src/modules/digital-pass/schema.js";
import { checkIns } from "../src/modules/check-in/schema.js";
import { locations, gates } from "../src/modules/location/schema.js";

const T = randomUUID();
const ACTOR = randomUUID();
const LOC = randomUUID();
const GATE = randomUUID();
const PHONE = "+919811100777";
const HOUR = 3_600_000;
const BH = { mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null };
const v = { out30h: randomUUID(), out2h: randomUUID(), reentry: randomUUID(), noCheckout: randomUUID(), failS3: randomUUID(), erased: randomUUID() };

const w = <R>(fn: (tx: any) => Promise<R>) => runWithTenant(T, () => db.transaction(fn));
const r = <R>(fn: (tx: any) => Promise<R>) => runWithTenant(T, () => scopedRead(fn));

async function visit(id: string, photoRef: string | null, extra: Record<string, unknown> = {}) {
  await w((tx) => tx.insert(visitRequests).values({
    id, tenantId: T, locationId: LOC, hostEmployeeId: ACTOR, status: "approved",
    visitorName: `n-${id}`, visitorPhone: PHONE, visitorPhoneLookup: phoneLookup(PHONE),
    photoRef, createdBy: ACTOR, updatedBy: ACTOR, ...extra,
  }));
}
async function pass(visitId: string): Promise<string> {
  const id = randomUUID();
  await w((tx) => tx.insert(digitalPasses).values({
    id, tenantId: T, visitRequestId: visitId, locationId: LOC, passNumber: id.slice(0, 8), passType: "single",
    qrJwt: "x", validFrom: new Date(), validUntil: new Date(Date.now() + 9 * HOUR), createdBy: ACTOR, updatedBy: ACTOR,
  }));
  return id;
}
async function event(passId: string, direction: "in" | "out", hoursAgo: number) {
  await w((tx) => tx.insert(checkIns).values({
    tenantId: T, passId, locationId: LOC, gateId: GATE, direction, timestamp: new Date(Date.now() - hoursAgo * HOUR), createdBy: ACTOR,
  }));
}
const photoOf = async (id: string) => (await r((tx) => tx.select().from(visitRequests).where(eq(visitRequests.id, id))))[0]!;

beforeAll(async () => {
  await w((tx) => tx.insert(locations).values({ id: LOC, tenantId: T, name: "L", businessHours: BH, createdBy: ACTOR, updatedBy: ACTOR }));
  await w((tx) => tx.insert(gates).values({ id: GATE, tenantId: T, locationId: LOC, name: "G", createdBy: ACTOR, updatedBy: ACTOR }));
  await visit(v.out30h, "photos/out30h.jpg");
  await visit(v.out2h, "photos/out2h.jpg");
  await visit(v.reentry, "photos/reentry.jpg");
  await visit(v.noCheckout, "photos/nocheckout.jpg");
  await visit(v.failS3, "fail/photo.jpg");
  for (const [id, hrs] of [[v.out30h, 30], [v.out2h, 2], [v.failS3, 30]] as const) {
    const p = await pass(id); await event(p, "in", hrs + 1); await event(p, "out", hrs);
  }
  const pr = await pass(v.reentry); await event(pr, "in", 60); await event(pr, "out", 40); await event(pr, "in", 3);
});

afterAll(async () => {
  await w(async (tx) => {
    await tx.delete(checkIns).where(eq(checkIns.tenantId, T));
    await tx.delete(digitalPasses).where(eq(digitalPasses.tenantId, T));
    await tx.delete(consentLog).where(eq(consentLog.tenantId, T));
    await tx.delete(visitRequests).where(eq(visitRequests.tenantId, T));
    await tx.delete(gates).where(eq(gates.tenantId, T));
    await tx.delete(locations).where(eq(locations.id, LOC));
  });
});

describe("DEF-22 biometric photo purge", () => {
  it("deletes the photo >24h after check-out only; keeps recent/no-checkout/re-entered; retries storage failures", async () => {
    const res = await processBiometricPhotoPurge(db, scannerDb);
    expect(res.purgedCount).toBeGreaterThanOrEqual(1);
    const a = await photoOf(v.out30h);
    expect(a.photoRef).toBeNull();
    expect(a.photoPurgedAt).toBeInstanceOf(Date);
    expect(deleted).toContain("photos/out30h.jpg");
    for (const id of [v.out2h, v.reentry, v.noCheckout]) expect((await photoOf(id)).photoRef).not.toBeNull();
    // storage failure: pointer kept so the next sweep retries
    expect((await photoOf(v.failS3)).photoRef).toBe("fail/photo.jpg");
    // not-before: still kept 23h after... and purged once 24h have elapsed
    expect((await photoOf(v.out2h)).photoRef).toBe("photos/out2h.jpg");
    await processBiometricPhotoPurge(db, scannerDb, { now: new Date(Date.now() + 23 * HOUR) });
    expect((await photoOf(v.out2h)).photoRef).toBeNull();
    // re-entry visit deferred until its final exit
    expect((await photoOf(v.reentry)).photoRef).not.toBeNull();
  });
});

describe("DEF-22 storage unconfigured", () => {
  it("does not stamp or null the photo when S3_BUCKET is unset", async () => {
    const id = randomUUID();
    await visit(id, "photos/nos3.jpg");
    const p = await pass(id); await event(p, "in", 51); await event(p, "out", 50);
    const saved = process.env.S3_BUCKET; delete process.env.S3_BUCKET;
    try {
      const res = await processBiometricPhotoPurge(db, scannerDb);
      expect(res.purgedCount).toBe(0);
    } finally { process.env.S3_BUCKET = saved; }
    const row = await photoOf(id);
    expect(row.photoRef).toBe("photos/nos3.jpg");
    expect(row.photoPurgedAt).toBeNull();
    expect(deleted).not.toContain("photos/nos3.jpg");
  });
});

describe("DEF-13 consent_log", () => {
  it("refuses a PII visitor_ref and stores only an opaque ref", async () => {
    await expect(w((tx) => logConsent(tx, T, PHONE, "visit_management", ["phone"]))).rejects.toThrow(/opaque/);
    await w((tx) => logConsent(tx, T, v.erased, "visit_management", ["name", "phone"]));
    const rows = await r((tx) => tx.select().from(consentLog).where(eq(consentLog.tenantId, T)));
    expect(rows.map((x: any) => x.visitorRef)).toEqual([v.erased]);
    expect(JSON.stringify(rows)).not.toContain("9811100777");
  });

  it("route no longer passes the visitor phone as the consent ref", () => {
    const src = readFileSync(new URL("../src/modules/visit-request/routes.ts", import.meta.url), "utf8");
    const call = src.slice(src.indexOf("logConsent("), src.indexOf("logConsent(") + 200);
    expect(call).not.toMatch(/visitorPhone/);
  });

  it("migration 0021 scrubs existing cleartext-phone rows (idempotent) and leaves opaque refs", async () => {
    // simulate legacy rows written before the fix (raw phone as visitor_ref)
    await w(async (tx) => {
      await tx.insert(consentLog).values([
        { tenantId: T, visitorRef: PHONE, purpose: "p", dataCollected: [] },
        { tenantId: T, visitorRef: "9811100778", purpose: "p", dataCollected: [] },
      ]);
    });
    const ddl = readFileSync(new URL("../migrations/0021_consent_log_scrub_biometric_purge.sql", import.meta.url), "utf8");
    const conn = await sqlClient.reserve(); // BEGIN/COMMIT in the file needs one dedicated connection
    try {
      await conn.unsafe(ddl);
      await conn.unsafe(ddl); // idempotent
    } finally { conn.release(); }
    const refs: string[] = (await r((tx) => tx.select().from(consentLog).where(eq(consentLog.tenantId, T)))).map((x: any) => x.visitorRef);
    expect(refs).toHaveLength(3);
    expect(refs.filter((x) => /^legacy-[0-9a-f-]{36}$/.test(x))).toHaveLength(2);
    expect(refs).toContain(v.erased);
    expect(refs.join(",")).not.toMatch(/98111007/);
    // RLS still FORCEd after the migration
    const [{ f }] = await sqlClient`SELECT relforcerowsecurity AS f FROM pg_class WHERE oid = 'visitor.consent_log'::regclass`;
    expect(f).toBe(true);
  });

  it("erasure purge also unlinks consent_log rows of the erased visit (DEF-01 guarantees intact)", async () => {
    await visit(v.erased, null, { erasureRequestedAt: new Date(Date.now() - 80 * HOUR) });
    await w((tx) => logConsent(tx, T, v.erased, "security", ["name"]));
    await processPurgeCycle(db, scannerDb);
    const row = await photoOf(v.erased);
    expect(row.visitorName).toBe(PURGED_SENTINEL);
    expect(row.visitorPhoneLookup).toBeNull();
    const refs: string[] = (await r((tx) => tx.select().from(consentLog).where(eq(consentLog.tenantId, T)))).map((x: any) => x.visitorRef);
    expect(refs).not.toContain(v.erased);
    expect(refs.filter((x) => x.startsWith("erased-")).length).toBe(2);
  });
});
