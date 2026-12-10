/**
 * PRO-D1 (RFQ + auction) — a blacklisted / debarred vendor is refused
 * synchronously (422 VENDOR_BLACKLISTED, nothing queued) at RFQ response and at
 * auction bid entry, and cannot be RFQ-awarded; a clean vendor proceeds.
 * Reuses the same isVendorBarredTx gate as the tender fix.
 */
import { describe, it, expect, afterAll, beforeAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
process.env.PII_ENC_KEY = process.env.PII_ENC_KEY ?? "test_pii_encryption_key_32chars!!";
import { eq } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";

const published: Array<{ topic: string; msg: unknown }> = [];
vi.mock("../src/shared/infra.js", async (orig) => {
  const real = await orig<typeof import("../src/shared/infra.js")>();
  return {
    ...real,
    queue: { publish: async (topic: string, msg: unknown) => { published.push({ topic, msg }); } },
    cache: { ...real.cache, invalidate: async () => {} },
  };
});

import { db, sqlClient } from "../src/shared/db.js";
import { HttpError } from "../src/shared/context.js";
import { procurementVendors } from "../src/modules/vendor/schema.js";
import { vendorBlacklist } from "../src/modules/vendor-blacklist/schema.js";
import { procurementRfqs, procurementRfqResponses } from "../src/modules/rfq/schema.js";
import * as vendorRepo from "../src/modules/vendor/repo.js";
import * as blacklistRepo from "../src/modules/vendor-blacklist/repo.js";
import * as rfqCommands from "../src/modules/rfq/commands.js";
import * as auctionCommands from "../src/modules/auction/commands.js";

const TENANT = "3c002000-cccc-4000-8000-0000000000d2";
const CREATOR = randomUUID();
const APPROVER = randomUUID();
const rfqId = randomUUID();
const ctxAs = (actorId: string) => ({ tenantId: TENANT, actorId, correlationId: "corr-pro-d1-ra" }) as never;
const inTenant = <T>(fn: () => Promise<T>) => runWithTenant(TENANT, fn);

async function clean() {
  await inTenant(() => db.transaction(async (tx) => {
    await tx.delete(procurementRfqResponses).where(eq(procurementRfqResponses.tenantId, TENANT));
    await tx.delete(procurementRfqs).where(eq(procurementRfqs.tenantId, TENANT));
    await tx.delete(vendorBlacklist).where(eq(vendorBlacklist.tenantId, TENANT));
    await tx.delete(procurementVendors).where(eq(procurementVendors.tenantId, TENANT));
  }));
}
async function seedVendor(id: string, vendorType = "registered") {
  await inTenant(() => db.transaction((tx) => vendorRepo.insertVendor(tx, {
    id, tenantId: TENANT, name: "RA Gate Vendor", vendorType, kycStatus: "pending", createdBy: CREATOR, updatedBy: CREATOR,
  } as never)));
}

beforeAll(async () => {
  await clean();
  await inTenant(() => db.transaction((tx) => tx.insert(procurementRfqs).values({
    id: rfqId, tenantId: TENANT, rfqNo: "RFQ-PRO-D1", title: "Gate", closingDate: "2999-12-31", status: "closed",
    createdBy: CREATOR, updatedBy: CREATOR,
  } as never)));
});
afterAll(async () => { await clean(); await sqlClient.end(); });

const respondBody = { items: [{ itemName: "W", unitPrice: 10 }], termsAccepted: true } as never;
const auctionBody = (vendorId: string) => ({ vendorId, bidMinor: 1000, isMse: false }) as never;

describe("PRO-D1 RFQ response gate", () => {
  it("clean vendor responds normally", async () => {
    const v = randomUUID(); await seedVendor(v);
    published.length = 0;
    const out = await inTenant(() => rfqCommands.respondToRfq(ctxAs(v), rfqId, respondBody));
    expect(out.status).toBe("accepted");
    expect(published).toHaveLength(1);
  });

  it("blacklisted vendor is refused synchronously (422 VENDOR_BLACKLISTED), nothing queued", async () => {
    const v = randomUUID(); await seedVendor(v, "blacklisted");
    published.length = 0;
    const err = await inTenant(() => rfqCommands.respondToRfq(ctxAs(v), rfqId, respondBody)).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(422);
    expect(err.code).toBe("VENDOR_BLACKLISTED");
    expect(published).toHaveLength(0);
  });

  it("an active tenant blacklist row is refused synchronously", async () => {
    const v = randomUUID(); await seedVendor(v);
    await inTenant(() => blacklistRepo.insertBlacklist({
      tenantId: TENANT, vendorId: v, reason: "test", blacklistedBy: CREATOR, createdBy: CREATOR, status: "active",
    } as never));
    published.length = 0;
    const err = await inTenant(() => rfqCommands.respondToRfq(ctxAs(v), rfqId, respondBody)).catch((e) => e);
    expect(err.code).toBe("VENDOR_BLACKLISTED");
    expect(published).toHaveLength(0);
  });

  it("award to a vendor blacklisted after responding is refused synchronously", async () => {
    const v = randomUUID(); await seedVendor(v);
    const responseId = randomUUID();
    await inTenant(() => db.transaction((tx) => tx.insert(procurementRfqResponses).values({
      id: responseId, tenantId: TENANT, rfqId, vendorId: v, createdBy: v, updatedBy: v,
    } as never)));
    await inTenant(() => db.transaction((tx) =>
      tx.update(procurementVendors).set({ vendorType: "blacklisted" }).where(eq(procurementVendors.id, v))));
    published.length = 0;
    const err = await inTenant(() => rfqCommands.awardRfq(ctxAs(APPROVER), rfqId, { responseId } as never)).catch((e) => e);
    expect(err.code).toBe("VENDOR_BLACKLISTED");
    expect(published).toHaveLength(0);
  });
});

describe("PRO-D1 auction bid gate", () => {
  it("clean vendor bids normally", async () => {
    const v = randomUUID(); await seedVendor(v);
    published.length = 0;
    const out = await inTenant(() => auctionCommands.submitBid(ctxAs(v), randomUUID(), auctionBody(v)));
    expect(out.status).toBe("accepted");
    expect(published).toHaveLength(1);
  });

  it("blacklisted vendor is refused synchronously (422 VENDOR_BLACKLISTED), nothing queued", async () => {
    const v = randomUUID(); await seedVendor(v, "blacklisted");
    published.length = 0;
    const err = await inTenant(() => auctionCommands.submitBid(ctxAs(v), randomUUID(), auctionBody(v))).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(422);
    expect(err.code).toBe("VENDOR_BLACKLISTED");
    expect(published).toHaveLength(0);
  });
});
