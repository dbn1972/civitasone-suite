/**
 * PRO-D1 — a blacklisted / debarred vendor is refused at bid ENTRY with a
 * synchronous 422 VENDOR_BLACKLISTED (not a 202 followed by an async reject),
 * and cannot be technically qualified. A clean vendor still bids normally.
 * The award-time check (tender/consumer.ts) is covered by tender-lifecycle.test.ts.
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
import { procurementTenders, procurementTenderBids } from "../src/modules/tender/schema.js";
import * as vendorRepo from "../src/modules/vendor/repo.js";
import * as blacklistRepo from "../src/modules/vendor-blacklist/repo.js";
import * as tenderRepo from "../src/modules/tender/repo.js";
import * as commands from "../src/modules/tender/commands.js";

const TENANT = "3c002000-cccc-4000-8000-0000000000d1";
const ACTOR = randomUUID();
const ctx = { tenantId: TENANT, actorId: ACTOR, correlationId: "corr-pro-d1" } as never;
const tenderId = randomUUID();

async function clean() {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.delete(procurementTenderBids).where(eq(procurementTenderBids.tenantId, TENANT));
    await tx.delete(procurementTenders).where(eq(procurementTenders.tenantId, TENANT));
    await tx.delete(vendorBlacklist).where(eq(vendorBlacklist.tenantId, TENANT));
    await tx.delete(procurementVendors).where(eq(procurementVendors.tenantId, TENANT));
  }));
}
async function seedVendor(id: string, vendorType = "registered") {
  await runWithTenant(TENANT, () => db.transaction((tx) => vendorRepo.insertVendor(tx, {
    id, tenantId: TENANT, name: "Bid Gate Vendor", vendorType, kycStatus: "pending", createdBy: ACTOR, updatedBy: ACTOR,
  } as never)));
}

beforeAll(async () => {
  await clean();
  await runWithTenant(TENANT, () => db.transaction((tx) => tenderRepo.insertTender(tx, {
    id: tenderId, tenantId: TENANT, tenderNo: "T-PRO-D1-1", title: "Gate", type: "open",
    estimatedMinor: 1_000_000n, emdAmountMinor: 0n, currency: "INR", bidClosingDate: "2999-12-31",
    status: "published", createdBy: ACTOR, updatedBy: ACTOR,
  } as never)));
});
afterAll(async () => { await clean(); await sqlClient.end(); });

const bid = (vendorId: string) => ({ vendorId, vendorName: "V", financialAmountMinor: 1000 });

describe("PRO-D1 bid-entry blacklist gate", () => {
  it("clean vendor bids normally (command accepted and published)", async () => {
    const v = randomUUID(); await seedVendor(v);
    published.length = 0;
    const out = await runWithTenant(TENANT, () => commands.submitBid(ctx, tenderId, bid(v) as never));
    expect(out.status).toBe("accepted");
    expect(published).toHaveLength(1);
  });

  it("vendorType=blacklisted is refused synchronously with 422 VENDOR_BLACKLISTED, nothing queued", async () => {
    const v = randomUUID(); await seedVendor(v, "blacklisted");
    published.length = 0;
    const err = await runWithTenant(TENANT, () => commands.submitBid(ctx, tenderId, bid(v) as never)).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.statusCode ?? err.status).toBe(422);
    expect(err.code).toBe("VENDOR_BLACKLISTED");
    expect(published).toHaveLength(0);
  });

  it("an active tenant blacklist row is refused synchronously", async () => {
    const v = randomUUID(); await seedVendor(v);
    await runWithTenant(TENANT, () => blacklistRepo.insertBlacklist({
      tenantId: TENANT, vendorId: v, reason: "test", blacklistedBy: ACTOR, createdBy: ACTOR, status: "active",
    } as never));
    published.length = 0;
    const err = await runWithTenant(TENANT, () => commands.submitBid(ctx, tenderId, bid(v) as never)).catch((e) => e);
    expect(err.code).toBe("VENDOR_BLACKLISTED");
    expect(published).toHaveLength(0);
  });

  it("a blacklisted vendor's bid cannot be technically qualified (sync 422)", async () => {
    const v = randomUUID(); await seedVendor(v);
    const bidId = randomUUID();
    await runWithTenant(TENANT, () => db.transaction((tx) => tenderRepo.insertBid(tx, {
      id: bidId, tenderId, tenantId: TENANT, vendorId: v, vendorName: "V", bidNo: "B-PRO-D1",
      bidAmount: 0n, currency: "INR", createdBy: ACTOR, updatedBy: ACTOR,
    } as never)));
    await runWithTenant(TENANT, () => db.transaction((tx) =>
      tx.update(procurementVendors).set({ vendorType: "blacklisted" }).where(eq(procurementVendors.id, v))));
    published.length = 0;
    const err = await runWithTenant(TENANT, () => commands.technicalEvaluate(ctx, tenderId, { results: [{ bidId, qualified: true }] } as never)).catch((e) => e);
    expect(err.code).toBe("VENDOR_BLACKLISTED");
    expect(published).toHaveLength(0);
  });
});
