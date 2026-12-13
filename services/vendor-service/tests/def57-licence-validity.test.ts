/**
 * DEF-57 / UAT MUN-05 — street-vendor licence expiry, renewal and the binding
 * Town Vending Committee decision.
 *   (a) an approved RENEWAL extends the licence (new valid_until);
 *   (b) issuance always sets the expiry (configured validity when omitted);
 *   (c) issuance / renewal are BLOCKED until the TVC decision is approved.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { registerRegistrationConsumers } from "../src/modules/registrations/consumer.js";
import { registerCommitteeConsumers } from "../src/modules/committee/consumer.js";
import { registerLicenceConsumers } from "../src/modules/licences/consumer.js";
import { registerLifecycleConsumers } from "../src/modules/lifecycle/consumer.js";
import * as lifecycleCommands from "../src/modules/lifecycle/commands.js";
import * as licenceCommands from "../src/modules/licences/commands.js";
import * as licenceRepo from "../src/modules/licences/repo.js";
import { addMonthsUtc, computeValidUntil, renewedValidUntil } from "../src/modules/licences/domain.js";
import { committeeDecisionOf } from "../src/modules/committee/domain.js";
import { hdr, drainQueue, waitFor, TENANT_A, ACTOR_A, confirmFeePaid } from "./support.js";

let app: FastifyInstance;
let aadhaarSeq = 700000000000;

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  registerRegistrationConsumers(queue);
  registerCommitteeConsumers(queue);
  registerLicenceConsumers(queue);
  registerLifecycleConsumers(queue);
  await queue.start();
});

afterAll(async () => {
  await app.close();
  await sqlClient.end();
});

type Outcome = "approve" | "reject" | "defer" | "pending" | "none";

/** Registration approved by the officer + fee confirmed, with the TVC review in the given state. */
async function registration(outcome: Outcome): Promise<{ regId: string; reviewId: string | null }> {
  const create = await app.inject({
    method: "POST",
    url: "/v1/vendor/registrations",
    headers: hdr(ACTOR_A, TENANT_A, ["vendor_user"]),
    payload: { vendorName: "Def57 Vendor", aadhaarConsent: true, vendorAadhaar: String(++aadhaarSeq), vendorPhone: "9876500057", category: "food" },
  });
  const regId = (create.json() as { id: string }).id;
  await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/vendor/registrations/${regId}`, headers: hdr() })).statusCode === 200);
  await app.inject({ method: "POST", url: `/v1/vendor/registrations/${regId}/submit`, headers: hdr() });
  await drainQueue();

  let reviewId: string | null = null;
  if (outcome !== "none") {
    const assign = await app.inject({
      method: "POST",
      url: "/v1/vendor/committee/reviews",
      headers: hdr(),
      payload: { registrationId: regId, committeeType: "town_vending_committee" },
    });
    await drainQueue();
    reviewId = (assign.json() as { id: string }).id;
    if (outcome !== "pending") {
      await app.inject({
        method: "POST",
        url: `/v1/vendor/committee/reviews/${reviewId}/complete`,
        headers: hdr(),
        payload: { findings: {}, recommendation: outcome },
      });
      await drainQueue();
    }
  } else {
    // allow the decide route (needs under_review) with no committee review at all
    await sqlClient.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
      await tx`UPDATE vendor.vendor_registrations SET status = 'under_review' WHERE id = ${regId}`;
    });
  }
  // The registration decision route does not consult the committee (out of scope); the LICENCE does.
  await app.inject({ method: "POST", url: "/v1/vendor/committee/decide", headers: hdr(), payload: { registrationId: regId, decision: "approved" } });
  await drainQueue();
  await confirmFeePaid(regId, "food", TENANT_A);
  return { regId, reviewId };
}

async function issue(regId: string, extra: Record<string, unknown> = {}) {
  return app.inject({
    method: "POST",
    url: "/v1/vendor/licences",
    headers: hdr(),
    payload: { registrationId: regId, zone: "Zone 5", spotNumber: "S-57", ...extra },
  });
}

async function issueAndWait(regId: string, extra: Record<string, unknown> = {}) {
  const res = await issue(regId, extra);
  expect(res.statusCode).toBe(202);
  const id = (res.json() as { id: string }).id;
  await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/vendor/licences/${id}`, headers: hdr() })).statusCode === 200);
  return id;
}

type Lic = { id: string; status: string; validFrom: string; validUntil: string | null };
async function getLicence(id: string): Promise<Lic> {
  return (await app.inject({ method: "GET", url: `/v1/vendor/licences/${id}`, headers: hdr() })).json().data;
}

async function licenceCount(regId: string): Promise<number> {
  const rows = await sqlClient.begin(async (tx) => {
    await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
    return tx`SELECT id FROM vendor.vendor_licences WHERE registration_id = ${regId}`;
  });
  return rows.length;
}

describe("DEF-57 domain helpers", () => {
  it("adds calendar months in UTC, clamping short months", () => {
    expect(addMonthsUtc(new Date("2026-01-31T00:00:00Z"), 1).toISOString()).toBe("2026-02-28T00:00:00.000Z");
    expect(addMonthsUtc(new Date("2026-03-15T10:00:00Z"), 12).toISOString()).toBe("2027-03-15T10:00:00.000Z");
  });

  it("renewal extends from the later of now and the current expiry", () => {
    const now = new Date("2026-06-01T00:00:00Z");
    expect(renewedValidUntil(new Date("2026-12-01T00:00:00Z"), now).toISOString()).toBe("2027-12-01T00:00:00.000Z");
    expect(renewedValidUntil(new Date("2026-01-01T00:00:00Z"), now).toISOString()).toBe("2027-06-01T00:00:00.000Z");
    expect(renewedValidUntil(null, now).toISOString()).toBe("2027-06-01T00:00:00.000Z");
  });

  it("committeeDecisionOf: only the latest town_vending_committee review is binding", () => {
    const d = (o: Partial<{ committeeType: string; status: string; recommendation: string | null; at: number }>) => ({
      committeeType: o.committeeType ?? "town_vending_committee",
      status: o.status ?? "reviewed",
      recommendation: o.recommendation ?? "approve",
      createdAt: new Date(o.at ?? 1),
    });
    expect(committeeDecisionOf([])).toBe("none");
    expect(committeeDecisionOf([d({ committeeType: "zone_committee" })])).toBe("none");
    expect(committeeDecisionOf([d({ status: "pending", recommendation: null })])).toBe("pending");
    expect(committeeDecisionOf([d({})])).toBe("approved");
    expect(committeeDecisionOf([d({ recommendation: "allocate_zone" })])).toBe("approved");
    expect(committeeDecisionOf([d({ recommendation: "reject" })])).toBe("rejected");
    expect(committeeDecisionOf([d({ recommendation: "defer" })])).toBe("deferred");
    expect(committeeDecisionOf([d({ at: 1 }), d({ at: 2, recommendation: "reject" })])).toBe("rejected");
  });
});

describe("DEF-57(b) — issuance sets the expiry", () => {
  it("defaults validity to the configured term when the caller sends no dates", async () => {
    const { regId } = await registration("approve");
    const before = Date.now();
    const id = await issueAndWait(regId);
    const lic = await getLicence(id);
    expect(lic.validUntil).not.toBeNull();
    const from = new Date(lic.validFrom);
    expect(Math.abs(from.getTime() - before)).toBeLessThan(60_000);
    expect(new Date(lic.validUntil!).toISOString()).toBe(computeValidUntil(from).toISOString());
    expect(new Date(lic.validUntil!).getTime()).toBeGreaterThan(from.getTime() + 300 * 24 * 3600 * 1000);
  });

  it("derives the expiry from validFrom when only validFrom is given", async () => {
    const { regId } = await registration("approve");
    const validFrom = "2026-03-01T00:00:00.000Z";
    const id = await issueAndWait(regId, { validFrom });
    const lic = await getLicence(id);
    expect(new Date(lic.validUntil!).toISOString()).toBe(addMonthsUtc(new Date(validFrom), 12).toISOString());
  });

  it("honours an explicit validUntil but rejects one that is not after validFrom", async () => {
    const { regId } = await registration("approve");
    const bad = await issue(regId, { validFrom: "2026-05-01T00:00:00.000Z", validUntil: "2026-04-01T00:00:00.000Z" });
    expect(bad.statusCode).toBeGreaterThanOrEqual(400);
    expect(bad.statusCode).toBeLessThan(500);
    const validUntil = "2028-01-01T00:00:00.000Z";
    const id = await issueAndWait(regId, { validFrom: "2026-05-01T00:00:00.000Z", validUntil });
    expect(new Date((await getLicence(id)).validUntil!).toISOString()).toBe(validUntil);
  });
  it("the consumer refuses a command with validUntil not after validFrom published around the route", async () => {
    const { regId } = await registration("approve");
    const ctx = { tenantId: TENANT_A, actorId: ACTOR_A, correlationId: randomUUID() } as never;
    const from = "2026-05-01T00:00:00.000Z";
    // validUntil before validFrom, then validUntil equal to validFrom (must be STRICTLY after).
    await licenceCommands.issueLicence(ctx, regId, "Zone 1", "S-1", from, "2026-04-01T00:00:00.000Z");
    await drainQueue();
    expect(await licenceCount(regId)).toBe(0);
    await licenceCommands.issueLicence(ctx, regId, "Zone 1", "S-1", from, from);
    await drainQueue();
    expect(await licenceCount(regId)).toBe(0);
  });
});

describe("DEF-57(c) — committee decision is binding on issuance", () => {
  for (const outcome of ["pending", "reject", "defer", "none"] as const) {
    it(`blocks issuance while the TVC decision is '${outcome}'`, async () => {
      const { regId } = await registration(outcome);
      const res = await issue(regId);
      expect(res.statusCode).toBe(422);
      expect((res.json() as { error?: { code?: string }; code?: string }).error?.code ?? (res.json() as { code?: string }).code)
        .toBe("COMMITTEE_DECISION_NOT_APPROVED");
      expect(await licenceCount(regId)).toBe(0);
    });
  }

  it("the consumer also refuses a command published around the route", async () => {
    const { regId } = await registration("reject");
    await licenceCommands.issueLicence(
      { tenantId: TENANT_A, actorId: ACTOR_A, correlationId: randomUUID() } as never,
      regId,
      "Zone 1",
      "S-1",
    );
    await drainQueue();
    expect(await licenceCount(regId)).toBe(0);
  });

  it("proceeds once the TVC decision is approved", async () => {
    const { regId } = await registration("approve");
    const id = await issueAndWait(regId);
    expect((await getLicence(id)).status).toBe("active");
  });
});

describe("DEF-57(a) — renewal extends the licence (MUN-05)", () => {
  async function renewalOf(licId: string) {
    const res = await app.inject({ method: "POST", url: "/v1/vendor/lifecycle/renewal", headers: hdr(), payload: { licenceId: licId } });
    expect(res.statusCode).toBe(202);
    await drainQueue();
    const rows = (await app.inject({ method: "GET", url: `/v1/vendor/lifecycle?licenceId=${licId}`, headers: hdr() })).json().data as Array<{
      id: string; renewalType: string; status: string; previousValidUntil: string | null; newValidUntil: string | null;
    }>;
    return rows.find((r) => r.renewalType === "renewal")!;
  }
  const decide = (id: string, body: Record<string, unknown>) =>
    app.inject({ method: "POST", url: `/v1/vendor/lifecycle/${id}/decide`, headers: hdr(), payload: body });

  it("an approved renewal moves the licence expiry forward and records old/new on the request", async () => {
    const { regId } = await registration("approve");
    const licId = await issueAndWait(regId);
    const before = await getLicence(licId);
    const renewal = await renewalOf(licId);

    const res = await decide(renewal.id, { decision: "approved" });
    expect(res.statusCode).toBe(202);
    await drainQueue();

    const after = await getLicence(licId);
    expect(new Date(after.validUntil!).getTime()).toBeGreaterThan(new Date(before.validUntil!).getTime());
    expect(new Date(after.validUntil!).toISOString()).toBe(
      computeValidUntil(new Date(before.validUntil!)).toISOString(),
    );
    expect(after.status).toBe("active");

    const decided = (await app.inject({ method: "GET", url: `/v1/vendor/lifecycle?licenceId=${licId}`, headers: hdr() })).json().data.find(
      (r: { id: string }) => r.id === renewal.id,
    );
    expect(decided.status).toBe("approved");
    expect(new Date(decided.previousValidUntil).toISOString()).toBe(new Date(before.validUntil!).toISOString());
    expect(new Date(decided.newValidUntil).toISOString()).toBe(new Date(after.validUntil!).toISOString());
  });

  it("uses the officer-supplied newValidUntil, and refuses one not after the current expiry", async () => {
    const { regId } = await registration("approve");
    const licId = await issueAndWait(regId);
    const before = await getLicence(licId);
    const renewal = await renewalOf(licId);

    const tooEarly = await decide(renewal.id, { decision: "approved", newValidUntil: new Date(new Date(before.validUntil!).getTime() - 1000).toISOString() });
    expect(tooEarly.statusCode).toBe(422);

    const target = new Date(new Date(before.validUntil!).getTime() + 400 * 24 * 3600 * 1000).toISOString();
    expect((await decide(renewal.id, { decision: "approved", newValidUntil: target })).statusCode).toBe(202);
    await drainQueue();
    expect(new Date((await getLicence(licId)).validUntil!).toISOString()).toBe(target);
  });

  it("a rejected renewal leaves the licence expiry unchanged", async () => {
    const { regId } = await registration("approve");
    const licId = await issueAndWait(regId);
    const before = await getLicence(licId);
    const renewal = await renewalOf(licId);
    expect((await decide(renewal.id, { decision: "rejected", reason: "Arrears" })).statusCode).toBe(202);
    await drainQueue();
    expect((await getLicence(licId)).validUntil).toBe(before.validUntil);
  });

  it("blocks renewal approval when the TVC decision is no longer approved, then proceeds once it is", async () => {
    const { regId, reviewId } = await registration("approve");
    const licId = await issueAndWait(regId);
    const before = await getLicence(licId);
    const renewal = await renewalOf(licId);

    const setRecommendation = (rec: string) =>
      sqlClient.begin(async (tx) => {
        await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
        await tx`UPDATE vendor.vendor_committee_reviews SET recommendation = ${rec} WHERE id = ${reviewId!}`;
      });

    await setRecommendation("reject");
    const blocked = await decide(renewal.id, { decision: "approved" });
    expect(blocked.statusCode).toBe(422);
    await drainQueue();
    expect((await getLicence(licId)).validUntil).toBe(before.validUntil);

    await setRecommendation("approve");
    expect((await decide(renewal.id, { decision: "approved" })).statusCode).toBe(202);
    await drainQueue();
    expect(new Date((await getLicence(licId)).validUntil!).getTime()).toBeGreaterThan(new Date(before.validUntil!).getTime());
  });

  it("the consumer refuses a renewal decision with an earlier newValidUntil published around the route", async () => {
    const { regId } = await registration("approve");
    const licId = await issueAndWait(regId);
    const before = await getLicence(licId);
    const renewal = await renewalOf(licId);
    await lifecycleCommands.decideLifecycleRequest(
      { tenantId: TENANT_A, actorId: ACTOR_A, correlationId: randomUUID() } as never,
      renewal.id,
      "approved",
      undefined,
      new Date(new Date(before.validUntil!).getTime() - 30 * 24 * 3600 * 1000).toISOString(),
    );
    await drainQueue();
    expect((await getLicence(licId)).validUntil).toBe(before.validUntil);
  });

  it("rolls the renewal decision back when the licence was cancelled after the consumer read it", async () => {
    const { regId } = await registration("approve");
    const licId = await issueAndWait(regId);
    const before = await getLicence(licId);
    const renewal = await renewalOf(licId);

    // The licence is cancelled between the consumer's pre-transaction read and its
    // transaction: serve the consumer the stale (still active) row while the DB says cancelled.
    const stale = await licenceRepo.findById(licId, TENANT_A);
    await sqlClient.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
      await tx`UPDATE vendor.vendor_licences SET status = 'cancelled' WHERE id = ${licId}`;
    });
    const spy = vi.spyOn(licenceRepo, "findById").mockResolvedValue(stale);
    try {
      await lifecycleCommands.decideLifecycleRequest(
        { tenantId: TENANT_A, actorId: ACTOR_A, correlationId: randomUUID() } as never,
        renewal.id,
        "approved",
      );
      await drainQueue();
    } finally {
      spy.mockRestore();
    }

    // The consumer THROWS ("licence is no longer active") so the whole transaction rolls back;
    // MemoryQueue logs that as queue_consumer_error and does not rethrow, so assert the end
    // state. Read the DB directly: GET /licences/:id is served from the (now stale) cache.
    const [row] = await sqlClient.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
      return tx`SELECT status, valid_until FROM vendor.vendor_licences WHERE id = ${licId}`;
    });
    expect(row.status).toBe("cancelled");
    expect(new Date(row.valid_until).toISOString()).toBe(new Date(before.validUntil!).toISOString());
    const req = (await app.inject({ method: "GET", url: `/v1/vendor/lifecycle?licenceId=${licId}`, headers: hdr() })).json().data.find(
      (r: { id: string }) => r.id === renewal.id,
    );
    expect(req.status).not.toBe("approved");
    expect(req.newValidUntil).toBeNull();
  });
});

describe("DEF-57 — migration 0008 backfills committee approval for existing approved data", () => {
  const sqlText = readFileSync(
    fileURLToPath(new URL("../migrations/0008_backfill_tvc_review.sql", import.meta.url)),
    "utf8",
  );
  const runMigration = () =>
    sqlClient.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
      await tx.unsafe(sqlText);
    });
  const reviewCount = async (regId: string) =>
    (await sqlClient.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
      return tx`SELECT id FROM vendor.vendor_committee_reviews WHERE registration_id = ${regId} AND committee_type = 'town_vending_committee'`;
    })).length;

  it("an approved registration with no TVC review is stranded until the backfill, which is idempotent", async () => {
    const { regId } = await registration("approve");
    // simulate legacy data: drop the review
    await sqlClient.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
      await tx`DELETE FROM vendor.vendor_committee_reviews WHERE registration_id = ${regId}`;
    });
    expect((await issue(regId)).statusCode).toBe(422);
    await runMigration();
    expect(await reviewCount(regId)).toBe(1);
    await runMigration();
    expect(await reviewCount(regId)).toBe(1);
    const id = await issueAndWait(regId);
    expect((await getLicence(id)).status).toBe("active");
  });
});
