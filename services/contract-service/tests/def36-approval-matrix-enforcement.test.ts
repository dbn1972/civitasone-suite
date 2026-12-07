/**
 * DEF-36 (High, Access-Control) — the approval-level matrix is ENFORCED on approve / activate / amend,
 * and every approval is segregated: a contract is approved + activated by someone other than its maker,
 * and an amendment (value and/or expiry change on an active contract) is a request that a DISTINCT
 * approver, holding the matrix level for the CUMULATIVE amended value, must approve.
 *
 * Matrix used (tenant-configured; thresholds are paise):
 *   L1  >= 1,000,000   procurement_admin
 *   L2  >= 5,000,000   finance_admin   (more senior)
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import { MemoryQueue } from "@civitasone/queue";
import { runWithTenant, withTenantConsumer } from "@civitasone/db";
import type { Queue, Handler } from "@civitasone/queue";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue as infraQueue } from "../src/shared/infra.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { contractContracts, contractAmendments } from "../src/modules/contracts/schema.js";
import { approvalLevels } from "../src/modules/approvals/schema.js";
import { registerContractConsumers } from "../src/modules/contracts/consumer.js";
import { allowedRolesForValue, assertActorMeetsLevel, cumulativeAmendmentBasis } from "../src/modules/approvals/domain.js";
import { COMMANDS } from "../src/topics.js";

const TENANT = randomUUID();
const MAKER = "00000000-d36a-4000-8000-0000000000a1";
const PROC2 = "00000000-d36a-4000-8000-0000000000a2"; // procurement_admin, distinct
const FIN = "00000000-d36a-4000-8000-0000000000a3";   // finance_admin
const SECRET = process.env.JWT_SECRET ?? "";

const tok = (sub: string, roles: string[]) => ({
  authorization: `Bearer ${signToken({ sub, tid: TENANT, roles }, SECRET, 3600)}`,
});
const asProc = (sub: string) => tok(sub, ["procurement_admin"]);
const asFin = (sub: string) => tok(sub, ["finance_admin"]);

const inTenant = <T>(fn: (tx: typeof db) => Promise<T>) =>
  runWithTenant(TENANT, () => db.transaction(async (tx) => fn(tx as unknown as typeof db)));

function wireTenantAwareQueue<Q extends Queue>(q: Q): Q {
  const rawSubscribe = q.subscribe.bind(q);
  q.subscribe = ((topic: string, handler: Handler) =>
    rawSubscribe(topic, withTenantConsumer(handler) as Handler)) as typeof q.subscribe;
  return q;
}

async function wipe() {
  await inTenant(async (tx) => {
    await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT));
    await tx.delete(contractAmendments).where(eq(contractAmendments.tenantId, TENANT));
    await tx.delete(contractContracts).where(eq(contractContracts.tenantId, TENANT));
    await tx.delete(approvalLevels).where(eq(approvalLevels.tenantId, TENANT));
  });
}

async function seed(status: string, valueMinor: bigint): Promise<string> {
  const id = randomUUID();
  await inTenant((tx) => tx.insert(contractContracts).values({
    id, tenantId: TENANT, contractNo: `D36-${id.slice(0, 8)}`, vendorId: randomUUID(),
    title: "DEF-36", valueMinor, currency: "INR", startDate: "2026-07-01", expiry: "2027-06-30",
    status, createdBy: MAKER, updatedBy: MAKER,
  }));
  return id;
}
const contract = async (id: string) =>
  (await inTenant((tx) => tx.select().from(contractContracts).where(eq(contractContracts.id, id))))[0]!;

// ── pure matrix functions ─────────────────────────────────────────────────────
const LEVELS = [
  { minValuePaise: 1_000_000n, requiredRole: "procurement_admin" },
  { minValuePaise: 5_000_000n, requiredRole: "finance_admin" },
];

describe("DEF-36 domain: matrix enforcement + cumulative basis", () => {
  it("a higher level is satisfied by its role or super_admin, not by a lower-tier role", () => {
    expect(allowedRolesForValue(6_000_000n, LEVELS)!.sort()).toEqual(["finance_admin", "super_admin"]);
    expect(allowedRolesForValue(2_000_000n, LEVELS)!.sort()).toEqual(["finance_admin", "procurement_admin", "super_admin"]);
    expect(allowedRolesForValue(500_000n, LEVELS)).toBeNull(); // below every threshold: no requirement
    expect(allowedRolesForValue(9n, [])).toBeNull();           // no matrix configured
    expect(() => assertActorMeetsLevel(["procurement_admin"], 6_000_000n, LEVELS, "approve")).toThrow(/APPROVAL_LEVEL_INSUFFICIENT/);
    expect(() => assertActorMeetsLevel(["finance_admin"], 6_000_000n, LEVELS, "approve")).not.toThrow();
  });

  it("cumulative basis = original + gross movement of applied amendments + this one", () => {
    // current 4.6M after one +600k applied => original 4.0M; new +500k => 4.0 + 0.6 + 0.5
    expect(cumulativeAmendmentBasis(4_600_000n, [600_000n], 500_000n)).toBe(5_100_000n);
    // +X then -X cannot ratchet under a threshold (gross, not net)
    expect(cumulativeAmendmentBasis(4_000_000n, [500_000n, -500_000n], 100_000n)).toBe(5_100_000n);
    expect(cumulativeAmendmentBasis(4_000_000n, [], 0n)).toBe(4_000_000n);
  });
});

// ── enforcement through the real routes + consumer ───────────────────────────
describe("DEF-36 routes: matrix + SoD enforced on approve / activate / amend", () => {
  let app: FastifyInstance;
  const q = infraQueue as unknown as MemoryQueue;

  beforeAll(async () => {
    await wipe();
    await inTenant(async (tx) => {
      await tx.insert(approvalLevels).values([
        { tenantId: TENANT, ordinal: 1, minValuePaise: 1_000_000n, requiredRole: "procurement_admin", label: "L1", createdBy: MAKER, updatedBy: MAKER },
        { tenantId: TENANT, ordinal: 2, minValuePaise: 5_000_000n, requiredRole: "finance_admin", label: "L2", createdBy: MAKER, updatedBy: MAKER },
      ]);
    });
    app = await buildApp();
    registerContractConsumers(wireTenantAwareQueue(q));
    await q.start();
  });
  afterAll(async () => { await q.drain(); await app.close(); await wipe(); await sqlClient.end(); });

  const post = (url: string, headers: Record<string, string>, payload: unknown = {}) =>
    app.inject({ method: "POST", url, headers, payload: payload as object });
  const patch = (url: string, headers: Record<string, string>, payload: unknown) =>
    app.inject({ method: "PATCH", url, headers, payload: payload as object });

  it("approve: below-level actor rejected 403; self-approval rejected 403 SOD; correct distinct approver succeeds", async () => {
    const id = await seed("draft", 6_000_000n); // L2 -> finance_admin
    const below = await post(`/v1/contract/contracts/${id}/approve`, asProc(PROC2));
    expect(below.statusCode).toBe(403);
    expect(below.json().code).toBe("APPROVAL_LEVEL_INSUFFICIENT");

    const self = await post(`/v1/contract/contracts/${id}/approve`, asFin(MAKER));
    expect(self.statusCode).toBe(403);
    expect(self.json().code).toBe("SOD_VIOLATION");

    const ok = await post(`/v1/contract/contracts/${id}/approve`, asFin(FIN));
    expect(ok.statusCode).toBe(202);
    await q.drain();
    expect((await contract(id)).status).toBe("approved");
  });

  it("approve: a value in the lower tier is approvable by the lower-tier role", async () => {
    const id = await seed("draft", 2_000_000n); // L1
    const ok = await post(`/v1/contract/contracts/${id}/approve`, asProc(PROC2));
    expect(ok.statusCode).toBe(202);
  });

  it("activate: below-level 403; the maker cannot activate own contract (SoD); correct distinct actor succeeds", async () => {
    const id = await seed("approved", 6_000_000n);
    const below = await post(`/v1/contract/contracts/${id}/activate`, asProc(PROC2));
    expect(below.statusCode).toBe(403);
    expect(below.json().code).toBe("APPROVAL_LEVEL_INSUFFICIENT");

    const self = await post(`/v1/contract/contracts/${id}/activate`, asFin(MAKER));
    expect(self.statusCode).toBe(403);
    expect(self.json().code).toBe("SOD_VIOLATION");

    const ok = await post(`/v1/contract/contracts/${id}/activate`, asFin(FIN));
    expect(ok.statusCode).toBe(202);
    await q.drain();
    expect((await contract(id)).status).toBe("active");
  });

  it("amend: a value+expiry change on an active contract cannot be self-approved and does not apply at request time", async () => {
    const id = await seed("active", 4_000_000n);
    const req = await patch(`/v1/contract/contracts/${id}/amend`, asProc(PROC2), {
      reason: "extend and increase", valueDelta: 100_000, newExpiry: "2028-06-30",
    });
    expect(req.statusCode).toBe(202);
    await q.drain();
    const pending = await contract(id);
    expect(pending.valueMinor).toBe(4_000_000n);   // untouched
    expect(pending.expiry).toBe("2027-06-30");     // untouched

    const self = await post(`/v1/contract/contracts/${id}/amendments/${req.json().id}/approve`, asProc(PROC2));
    expect(self.statusCode).toBe(403);
    expect(self.json().code).toBe("SOD_VIOLATION");
    await q.drain();
    const still = await contract(id);
    expect(still.valueMinor).toBe(4_000_000n);
    expect(still.expiry).toBe("2027-06-30");

    // a second amendment cannot be opened while one is pending
    const dup = await patch(`/v1/contract/contracts/${id}/amend`, asProc(PROC2), { reason: "another one", valueDelta: 1 });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe("AMENDMENT_PENDING");

    const ok = await post(`/v1/contract/contracts/${id}/amendments/${req.json().id}/approve`, asProc(MAKER));
    expect(ok.statusCode).toBe(202);
    await q.drain();
    const done = await contract(id);
    expect(done.valueMinor).toBe(4_100_000n);
    expect(done.expiry).toBe("2028-06-30");
  });

  it("amend: repeated small amendments escalate once the CUMULATIVE value crosses the higher threshold", async () => {
    const id = await seed("active", 4_000_000n); // L1 band

    // 1st: +600k => basis 4.6M (still L1): procurement_admin distinct approver is enough
    const r1 = await patch(`/v1/contract/contracts/${id}/amend`, asProc(PROC2), { reason: "first small step", valueDelta: 600_000 });
    await q.drain();
    const a1 = await post(`/v1/contract/contracts/${id}/amendments/${r1.json().id}/approve`, asProc(MAKER));
    expect(a1.statusCode).toBe(202);
    await q.drain();
    expect((await contract(id)).valueMinor).toBe(4_600_000n);

    // 2nd: +500k => cumulative basis 5.1M crosses L2: procurement_admin approver is now BELOW level
    const r2 = await patch(`/v1/contract/contracts/${id}/amend`, asProc(PROC2), { reason: "second small step", valueDelta: 500_000 });
    expect(r2.statusCode).toBe(202);
    await q.drain();
    const below = await post(`/v1/contract/contracts/${id}/amendments/${r2.json().id}/approve`, asProc(MAKER));
    expect(below.statusCode).toBe(403);
    expect(below.json().code).toBe("APPROVAL_LEVEL_INSUFFICIENT");
    expect((await contract(id)).valueMinor).toBe(4_600_000n);

    // a distinct finance_admin (the higher tier) succeeds
    const ok = await post(`/v1/contract/contracts/${id}/amendments/${r2.json().id}/approve`, asFin(FIN));
    expect(ok.statusCode).toBe(202);
    await q.drain();
    const done = await contract(id);
    expect(done.valueMinor).toBe(5_100_000n);
    const rows = await inTenant((tx) => tx.select().from(contractAmendments).where(eq(contractAmendments.contractId, id)));
    expect(rows.map((r) => r.status)).toEqual(["approved", "approved"]);
  });

  it("amend: a rejected amendment never changes the contract and frees the slot", async () => {
    const id = await seed("active", 4_000_000n);
    const r = await patch(`/v1/contract/contracts/${id}/amend`, asProc(PROC2), { reason: "will be rejected", valueDelta: 50_000 });
    await q.drain();
    const rej = await post(`/v1/contract/contracts/${id}/amendments/${r.json().id}/reject`, asProc(MAKER));
    expect(rej.statusCode).toBe(202);
    await q.drain();
    expect((await contract(id)).valueMinor).toBe(4_000_000n);
    const again = await patch(`/v1/contract/contracts/${id}/amend`, asProc(PROC2), { reason: "retry after reject", valueDelta: 1 });
    expect(again.statusCode).toBe(202);
  });

  it("consumer is authoritative: a forged self-approval (same actor) is dead-lettered and not applied", async () => {
    const id = await seed("active", 4_000_000n);
    const r = await patch(`/v1/contract/contracts/${id}/amend`, asProc(PROC2), { reason: "forged approve test", valueDelta: 10_000 });
    await q.drain();
    const amendmentId = r.json().id as string;
    await q.publish(COMMANDS.contractAmendApprove, {
      messageId: randomUUID(), type: COMMANDS.contractAmendApprove, tenantId: TENANT, actorId: PROC2,
      correlationId: "d36-forge", schemaVersion: "1.0", payload: { id, amendmentId, tenantId: TENANT },
    });
    await q.drain();
    expect((await contract(id)).valueMinor).toBe(4_000_000n);
  });
});
