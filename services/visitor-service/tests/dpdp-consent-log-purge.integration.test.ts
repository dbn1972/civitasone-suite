/**
 * DEF-13: consent_log.visitor_ref must never hold a raw phone, and the purge
 * worker must cascade into consent_log on erasure/retention.
 *
 * Integration test (needs the isolated CI DB, like dpdp-erasure-cascade).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, and } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { db, scopedRead } from "../src/shared/db.js";
import { scannerDb } from "../src/shared/scanner-db.js";
import { phoneBlindIndex } from "../src/shared/pii-crypto.js";
import { processPurgeCycle } from "../src/modules/dpdp/purge-worker.js";
import { logConsent } from "../src/modules/dpdp/consent.js";
import { consentLog } from "../src/modules/dpdp/schema.js";
import { visitRequests } from "../src/modules/visit-request/schema.js";
import { locations } from "../src/modules/location/schema.js";

const HOURS = 60 * 60_000;
const DAYS = 24 * HOURS;
const BH = { mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null } as const;

const TENANT = randomUUID();
const LOCATION_ID = randomUUID();
const ACTOR = randomUUID();
const ERASED_VR = randomUUID();
const OTHER_VR = randomUUID();
const ERASED_PHONE = "+919900011111";
const OTHER_PHONE = "+919900022222";
const LEGACY_PHONE = "+919900033333";
const LEGACY_VR = randomUUID();

async function refs(): Promise<string[]> {
  const rows = await runWithTenant(TENANT, () =>
    scopedRead((tx) => tx.select({ ref: consentLog.visitorRef }).from(consentLog).where(eq(consentLog.tenantId, TENANT))),
  );
  return rows.map((r) => r.ref);
}

beforeAll(async () => {
  await runWithTenant(TENANT, () =>
    db.transaction(async (tx) => {
      await tx.insert(locations).values({
        id: LOCATION_ID, tenantId: TENANT, name: "DEF13 Loc", businessHours: BH, createdBy: ACTOR, updatedBy: ACTOR,
      });
      const mk = (id: string, phone: string) => ({
        id, tenantId: TENANT, locationId: LOCATION_ID, hostEmployeeId: ACTOR, status: "approved",
        visitorName: `DEF13 ${id}`, visitorPhone: phone, visitorPhoneLookup: phoneBlindIndex(phone),
        createdBy: ACTOR, updatedBy: ACTOR,
      });
      await tx.insert(visitRequests).values([
        { ...mk(ERASED_VR, ERASED_PHONE), erasureRequestedAt: new Date(Date.now() - 80 * HOURS) },
        mk(OTHER_VR, OTHER_PHONE),
        { ...mk(LEGACY_VR, LEGACY_PHONE), erasureRequestedAt: new Date(Date.now() - 80 * HOURS) },
      ]);
      await logConsent(tx, TENANT, phoneBlindIndex(ERASED_PHONE), "visit_management");
      await logConsent(tx, TENANT, phoneBlindIndex(OTHER_PHONE), "visit_management");
      // Pre-fix row that stored the RAW phone as the ref.
      await logConsent(tx, TENANT, LEGACY_PHONE, "visit_management");
    }),
  );
  await processPurgeCycle(db, scannerDb, { retentionPeriodMs: 365 * DAYS, erasureSlaMs: 72 * HOURS, batchSize: 500 });
});

afterAll(async () => {
  await runWithTenant(TENANT, () =>
    db.transaction(async (tx) => {
      await tx.delete(consentLog).where(eq(consentLog.tenantId, TENANT));
      await tx.delete(visitRequests).where(eq(visitRequests.tenantId, TENANT));
      await tx.delete(locations).where(and(eq(locations.id, LOCATION_ID)));
    }),
  );
});

describe("consent_log phone handling (DEF-13)", () => {
  it("purges the erased visitor's consent_log row (blind-index ref)", async () => {
    expect(await refs()).not.toContain(phoneBlindIndex(ERASED_PHONE));
  });

  it("purges a legacy consent_log row that stored the raw phone", async () => {
    expect(await refs()).not.toContain(LEGACY_PHONE);
  });

  it("keeps the consent trail of a visitor who was not erased", async () => {
    expect(await refs()).toContain(phoneBlindIndex(OTHER_PHONE));
  });

  it("no remaining consent_log ref is a raw phone number", async () => {
    for (const r of await refs()) expect(r).not.toMatch(/^\+?\d{8,15}$/);
  });
});
