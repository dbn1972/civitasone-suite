/**
 * DEF-08 / DEF-12 / DEF-15 regression suite (refund-service). Real HTTP -> queue -> consumer -> Postgres (RLS on).
 *
 *  DEF-08  separation of duties across approve -> disburse -> reconcile, distinct roles, and a reversal capability
 *  DEF-12  applicant name/phone sealed at rest (enc:v2 envelope), masked on every read
 *  DEF-15  refund validated against the real original payment; one live refund per payment; over-refund refused
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { runWithTenant } from "@civitasone/db";
import * as requestsRepo from "../src/modules/requests/repo.js";
import { registerRequestConsumers } from "../src/modules/requests/consumer.js";
import { registerProcessingConsumers } from "../src/modules/processing/consumer.js";
import { registerReconciliationConsumers } from "../src/modules/reconciliation/consumer.js";
import { COMMANDS } from "../src/topics.js";
import { isEncrypted, decryptPii, resetPiiKeyCache } from "../src/shared/pii-crypto.js";
import { hdr, drainQueue, waitFor, uniqRef, seedPayment, TENANT_A, TENANT_B } from "./support.js";

let app: FastifyInstance;

const CREATOR = "f6000001-0000-4000-8000-0000000000a1";
const APPROVER_1 = "f6000001-0000-4000-8000-0000000000b1";
const APPROVER_2 = "f6000001-0000-4000-8000-0000000000b2";
const DISBURSER = "f6000001-0000-4000-8000-0000000000d1";
const RECONCILER = "f6000001-0000-4000-8000-0000000000e1";
const REVERSER = "f6000001-0000-4000-8000-0000000000f1";

const USER = ["refund_user"];
const APPROVER = ["refund_approver"];
const ADMIN = ["refund_admin"];
const BANK = { accountNumber: "123456789012", ifscCode: "SBIN0001234", accountHolderName: "Test Applicant" };

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  registerRequestConsumers(queue);
  registerProcessingConsumers(queue);
  registerReconciliationConsumers(queue);
  await queue.start();
});
afterAll(async () => {
  await app.close();
  await sqlClient.end();
});

type Json = Record<string, any>;
const j = (r: { json: () => unknown }) => r.json() as Json;

async function post(url: string, who: string, roles: string[], payload?: unknown, tenant = TENANT_A) {
  return app.inject({ method: "POST", url, headers: hdr(who, tenant, roles), ...(payload === undefined ? {} : { payload }) });
}
async function getReq(id: string, tenant = TENANT_A) {
  return app.inject({ method: "GET", url: `/v1/refund/requests/${id}`, headers: hdr(CREATOR, tenant, USER) });
}
async function statusOf(id: string): Promise<string> {
  return j(await getReq(id)).data.status;
}

function createPayload(ref: string, over: Json = {}) {
  return {
    applicantName: "Ramesh Kumar",
    applicantPhone: "9876543210",
    originalServiceType: "trade_licence",
    originalTransactionRef: ref,
    refundAmountMinor: "500000",
    refundReason: "overpayment",
    ...over,
  };
}

async function createRequest(ref: string, over: Json = {}, tenant = TENANT_A): Promise<string> {
  const res = await post("/v1/refund/requests", CREATOR, USER, createPayload(ref, over), tenant);
  expect(res.statusCode, JSON.stringify(res.json())).toBe(202);
  const { id } = j(res);
  await waitFor(async () => (await getReq(id, tenant)).statusCode === 200);
  return id as string;
}

/** create -> submit -> approve L1 (A1) -> approve L2 (A2); leaves the request `approved`. */
async function approvedRequest(ref = uniqRef("DEF08"), amount = "500000"): Promise<string> {
  await seedPayment(TENANT_A, ref, amount);
  const id = await createRequest(ref);
  expect((await post(`/v1/refund/requests/${id}/submit`, CREATOR, USER)).statusCode).toBe(202);
  await waitFor(async () => (await statusOf(id)) === "under_review");
  expect((await post("/v1/refund/processing/approve", APPROVER_1, APPROVER, { requestId: id, level: 1 })).statusCode).toBe(202);
  await drainQueue();
  expect((await post("/v1/refund/processing/approve", APPROVER_2, APPROVER, { requestId: id, level: 2 })).statusCode).toBe(202);
  await waitFor(async () => (await statusOf(id)) === "approved");
  return id;
}

async function initiate(id: string, who = DISBURSER): Promise<string> {
  const res = await post("/v1/refund/disbursements", who, ADMIN, { requestId: id, bankAccountDetails: BANK, disbursedAmountMinor: "500000" });
  expect(res.statusCode, JSON.stringify(res.json())).toBe(202);
  const { id: disbId } = j(res);
  await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/refund/disbursements/${disbId}`, headers: hdr(DISBURSER, TENANT_A, ADMIN) })).statusCode === 200);
  return disbId as string;
}
async function disb(disbId: string): Promise<Json> {
  return j(await app.inject({ method: "GET", url: `/v1/refund/disbursements/${disbId}`, headers: hdr(DISBURSER, TENANT_A, ADMIN) })).data;
}
async function completedDisbursement(id: string): Promise<string> {
  const disbId = await initiate(id);
  expect((await post(`/v1/refund/disbursements/${disbId}/complete`, DISBURSER, ADMIN, { disbursementRef: "UTR-1" })).statusCode).toBe(202);
  await waitFor(async () => (await disb(disbId)).status === "completed");
  return disbId;
}

async function rawRow(table: string, id: string, tenant = TENANT_A): Promise<Json> {
  return sqlClient.begin(async (tx) => {
    await tx`SELECT set_config('app.tenant_id', ${tenant}, true)`;
    const rows = await tx.unsafe(`SELECT * FROM refund.${table} WHERE id = $1`, [id]);
    return rows[0] as Json;
  });
}

// ------------------------------------------------------------------ DEF-12
describe("DEF-12: applicant PII is encrypted at rest and masked on read", () => {
  it("stores name and phone as enc:v2 envelopes (no plaintext) and the sealed values decrypt back", async () => {
    const ref = uniqRef("PII");
    await seedPayment(TENANT_A, ref, "500000");
    const id = await createRequest(ref);
    const row = await rawRow("refund_requests", id);
    expect(isEncrypted(row.applicant_name)).toBe(true);
    expect(isEncrypted(row.applicant_phone)).toBe(true);
    expect(row.applicant_name).not.toContain("Ramesh");
    expect(row.applicant_phone).not.toContain("98765");
    expect(decryptPii(row.applicant_name)).toBe("Ramesh Kumar");
    expect(decryptPii(row.applicant_phone)).toBe("9876543210");
  });

  it("masks name and phone on GET and on list; plaintext never appears in the response", async () => {
    const ref = uniqRef("PII");
    await seedPayment(TENANT_A, ref, "500000");
    const id = await createRequest(ref);
    const one = await getReq(id);
    expect(j(one).data.applicantName).toBe("R*** K***");
    expect(j(one).data.applicantPhone).toBe("******3210");
    expect(one.body).not.toContain("Ramesh");
    expect(one.body).not.toContain("9876543210");

    const list = await app.inject({ method: "GET", url: "/v1/refund/requests?pageSize=100", headers: hdr(CREATOR, TENANT_A, USER) });
    expect(list.body).not.toContain("Ramesh Kumar");
    expect(list.body).not.toContain("9876543210");
  });

  it("rejects a client-supplied enc: envelope (400) and fails closed with 503 when no key is configured", async () => {
    const ref = uniqRef("PII");
    await seedPayment(TENANT_A, ref, "500000");
    const smuggled = await post("/v1/refund/requests", CREATOR, USER, createPayload(ref, { applicantName: "enc:v2:k1:AAAA" }));
    expect(smuggled.statusCode).toBe(400);

    const saved = process.env.PII_ENC_KEY;
    try {
      delete process.env.PII_ENC_KEY;
      resetPiiKeyCache();
      const res = await post("/v1/refund/requests", CREATOR, USER, createPayload(ref));
      expect(res.statusCode).toBe(503);
      expect(j(res).code).toBe("ENCRYPTION_UNAVAILABLE");
    } finally {
      process.env.PII_ENC_KEY = saved;
      resetPiiKeyCache();
    }
  });

  it("legacy plaintext rows stay readable (masked) after the change", async () => {
    const id = randomUUID();
    await runWithTenant(TENANT_A, () =>
      db.transaction((tx) =>
        requestsRepo.insertRequest(tx, {
          id, tenantId: TENANT_A, requestNumber: `LEGACY/${id.slice(0, 8)}`, status: "requested",
          applicantName: "Sita Devi", applicantPhone: "9000011111", originalServiceType: "x",
          originalTransactionRef: uniqRef("LEGACY"), originalAmountMinor: 100n, refundAmountMinor: 100n,
          refundReason: "other", description: null, documents: [], currency: "INR", createdBy: CREATOR, updatedBy: CREATOR,
        }),
      ),
    );
    const res = await getReq(id);
    expect(j(res).data.applicantName).toBe("S*** D***");
    expect(j(res).data.applicantPhone).toBe("******1111");
  });
});

// ------------------------------------------------------------------ DEF-15
describe("DEF-15: refund is validated against the real payment; one live refund per payment", () => {
  it("rejects a refund against an unknown payment (422 ORIGINAL_PAYMENT_NOT_FOUND)", async () => {
    const res = await post("/v1/refund/requests", CREATOR, USER, createPayload(uniqRef("NOPAY")));
    expect(res.statusCode).toBe(422);
    expect(j(res).code).toBe("ORIGINAL_PAYMENT_NOT_FOUND");
  });

  it("is tenant-scoped: tenant B cannot refund tenant A's payment", async () => {
    const ref = uniqRef("XTENANT");
    await seedPayment(TENANT_A, ref, "500000");
    const res = await post("/v1/refund/requests", CREATOR, USER, createPayload(ref), TENANT_B);
    expect(res.statusCode).toBe(422);
    expect(j(res).code).toBe("ORIGINAL_PAYMENT_NOT_FOUND");
  });

  it("rejects refund > real payment even if the caller lies about the original amount", async () => {
    const ref = uniqRef("OVER");
    await seedPayment(TENANT_A, ref, "100000");
    const lie = await post("/v1/refund/requests", CREATOR, USER, createPayload(ref, { originalAmountMinor: "900000", refundAmountMinor: "900000" }));
    expect(lie.statusCode).toBe(422);
    expect(j(lie).code).toBe("ORIGINAL_AMOUNT_MISMATCH");
    const over = await post("/v1/refund/requests", CREATOR, USER, createPayload(ref, { refundAmountMinor: "100001" }));
    expect(over.statusCode).toBe(422);
    expect(j(over).code).toBe("REFUND_AMOUNT_INVALID");
  });

  it("a valid single refund works and the stored original amount is the payment's, not the caller's", async () => {
    const ref = uniqRef("OK");
    await seedPayment(TENANT_A, ref, "500000");
    const id = await createRequest(ref, { refundAmountMinor: "200000" });
    const row = await rawRow("refund_requests", id);
    expect(row.original_amount_minor).toBe("500000");
    expect(row.refund_amount_minor).toBe("200000");
  });

  it("refuses a second refund of the same payment (409), partial or full, and cumulative over-refund is impossible", async () => {
    const ref = uniqRef("DUP");
    await seedPayment(TENANT_A, ref, "500000");
    await createRequest(ref, { refundAmountMinor: "300000" });
    const second = await post("/v1/refund/requests", CREATOR, USER, createPayload(ref, { refundAmountMinor: "300000" }));
    expect(second.statusCode).toBe(409);
    expect(j(second).code).toBe("DUPLICATE_REFUND");
  });

  it("the consumer re-checks: a duplicate create command published past the route creates nothing", async () => {
    const ref = uniqRef("RACE");
    await seedPayment(TENANT_A, ref, "500000");
    await createRequest(ref);
    const dupId = randomUUID();
    await queue.publish(COMMANDS.createRequest, {
      messageId: randomUUID(), type: COMMANDS.createRequest, tenantId: TENANT_A, actorId: CREATOR,
      correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id: dupId, tenantId: TENANT_A, ...createPayload(ref) },
    });
    await drainQueue();
    expect((await getReq(dupId)).statusCode).toBe(404);
  });

  it("the unique index itself holds: a raw second live insert for one ref violates it, a withdrawn one frees the ref", async () => {
    const ref = uniqRef("IDX");
    await seedPayment(TENANT_A, ref, "500000");
    const first = await createRequest(ref);
    const insert = (status: string) =>
      runWithTenant(TENANT_A, () =>
        db.transaction((tx) =>
          requestsRepo.insertRequest(tx, {
            id: randomUUID(), tenantId: TENANT_A, requestNumber: `IDX/${randomUUID().slice(0, 8)}`, status,
            applicantName: "x", applicantPhone: "x", originalServiceType: "x", originalTransactionRef: ref,
            originalAmountMinor: 500000n, refundAmountMinor: 1n, refundReason: "other", description: null,
            documents: [], currency: "INR", createdBy: CREATOR, updatedBy: CREATOR,
          }),
        ),
      );
    await expect(insert("requested")).rejects.toMatchObject({ code: "23505" });
    // rejected/withdrawn/reversed rows do not occupy the payment
    await expect(insert("rejected")).resolves.toBeUndefined();
    expect((await post(`/v1/refund/requests/${first}/withdraw`, CREATOR, USER)).statusCode).toBe(202);
    await waitFor(async () => (await statusOf(first)) === "withdrawn");
    const again = await post("/v1/refund/requests", CREATOR, USER, createPayload(ref));
    expect(again.statusCode).toBe(202);
  });

  it("ignores a malformed receipt.captured event (no projection row, so no refund can ride on it)", async () => {
    const ref = uniqRef("BAD");
    await seedPayment(TENANT_A, ref, "-5");
    await seedPayment(TENANT_A, ref, "0");
    const res = await post("/v1/refund/requests", CREATOR, USER, createPayload(ref));
    expect(res.statusCode).toBe(422);
  });
});

// ------------------------------------------------------------------ DEF-08
describe("DEF-08: separation of duties, distinct roles, reversal", () => {
  it("roles are differentiated: approver cannot move money, admin cannot approve", async () => {
    const id = await approvedRequest();
    const asApprover = await post("/v1/refund/disbursements", APPROVER_1, APPROVER, { requestId: id, bankAccountDetails: BANK, disbursedAmountMinor: "500000" });
    expect(asApprover.statusCode).toBe(403);

    const ref = uniqRef("ROLE");
    await seedPayment(TENANT_A, ref, "500000");
    const rid = await createRequest(ref);
    await post(`/v1/refund/requests/${rid}/submit`, CREATOR, USER);
    await waitFor(async () => (await statusOf(rid)) === "under_review");
    const adminApprove = await post("/v1/refund/processing/approve", DISBURSER, ADMIN, { requestId: rid, level: 1 });
    expect(adminApprove.statusCode).toBe(403);
  });

  it("an approver (even holding the disburser role) cannot disburse the refund they approved", async () => {
    const id = await approvedRequest();
    const res = await post("/v1/refund/disbursements", APPROVER_1, ["refund_approver", "refund_admin"], { requestId: id, bankAccountDetails: BANK, disbursedAmountMinor: "500000" });
    expect(res.statusCode).toBe(409);
    expect(j(res).code).toBe("SEPARATION_OF_DUTIES");
  });

  it("the request creator cannot disburse their own refund", async () => {
    const id = await approvedRequest();
    const res = await post("/v1/refund/disbursements", CREATOR, ADMIN, { requestId: id, bankAccountDetails: BANK, disbursedAmountMinor: "500000" });
    expect(res.statusCode).toBe(409);
    expect(j(res).code).toBe("SEPARATION_OF_DUTIES");
  });

  it("the consumer enforces it too: an initiate command by an approver, published past the route, writes nothing", async () => {
    const id = await approvedRequest();
    const disbId = randomUUID();
    await queue.publish(COMMANDS.initiateDisbursement, {
      messageId: randomUUID(), type: COMMANDS.initiateDisbursement, tenantId: TENANT_A, actorId: APPROVER_1,
      correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id: disbId, tenantId: TENANT_A, requestId: id, bankAccountDetails: BANK, disbursedAmountMinor: "500000" },
    });
    await drainQueue();
    expect(await statusOf(id)).toBe("approved");
    expect(await rawRow("refund_disbursements", disbId)).toBeUndefined();
  });

  it("reconcile cannot be performed by the approver, the creator, the initiator or the completer; a distinct officer can", async () => {
    const id = await approvedRequest();
    const disbId = await completedDisbursement(id);
    for (const who of [APPROVER_1, APPROVER_2, CREATOR, DISBURSER]) {
      const res = await post(`/v1/refund/disbursements/${disbId}/reconcile`, who, ["refund_admin"]);
      expect(res.statusCode, who).toBe(409);
      expect(j(res).code).toBe("SEPARATION_OF_DUTIES");
    }
    // consumer-level (command published past the route as the approver): no stamp
    await queue.publish(COMMANDS.reconcile, {
      messageId: randomUUID(), type: COMMANDS.reconcile, tenantId: TENANT_A, actorId: APPROVER_1,
      correlationId: randomUUID(), schemaVersion: "1.0", payload: { id: disbId, tenantId: TENANT_A },
    });
    await drainQueue();
    expect((await disb(disbId)).reconciledAt).toBeNull();

    const ok = await post(`/v1/refund/disbursements/${disbId}/reconcile`, RECONCILER, ADMIN);
    expect(ok.statusCode).toBe(202);
    await waitFor(async () => (await disb(disbId)).reconciledAt !== null);
    expect((await disb(disbId)).reconciledBy).toBe(RECONCILER);
  });

  it("an approver cannot complete the payout either (complete/fail are part of the disburse stage)", async () => {
    const id = await approvedRequest();
    const disbId = await initiate(id);
    const res = await post(`/v1/refund/disbursements/${disbId}/complete`, APPROVER_1, ["refund_admin"], { disbursementRef: "UTR-X" });
    expect(res.statusCode).toBe(409);
    expect(j(res).code).toBe("SEPARATION_OF_DUTIES");
  });

  it("reversal: a distinct officer reverses a completed refund; request and disbursement become reversed; no double reversal", async () => {
    const id = await approvedRequest();
    const disbId = await completedDisbursement(id);
    expect(await statusOf(id)).toBe("refunded");

    // self-reversal / same-chain actors are barred; role is required
    for (const who of [DISBURSER, CREATOR, APPROVER_1]) {
      const res = await post(`/v1/refund/disbursements/${disbId}/reverse`, who, ADMIN, { reason: "paid to wrong account" });
      expect(res.statusCode, who).toBe(409);
    }
    expect((await post(`/v1/refund/disbursements/${disbId}/reverse`, REVERSER, APPROVER, { reason: "paid to wrong account" })).statusCode).toBe(403);
    expect((await post(`/v1/refund/disbursements/${disbId}/reverse`, REVERSER, ADMIN, { reason: "x" })).statusCode).toBe(400); // reason too short

    const ok = await post(`/v1/refund/disbursements/${disbId}/reverse`, REVERSER, ADMIN, { reason: "paid to wrong account" });
    expect(ok.statusCode).toBe(202);
    await waitFor(async () => (await disb(disbId)).status === "reversed");
    const d = await disb(disbId);
    expect(d.reversedBy).toBe(REVERSER);
    expect(d.reversalReason).toBe("paid to wrong account");
    expect(d.reversedAt).toBeTruthy();
    expect(await statusOf(id)).toBe("reversed");

    const again = await post(`/v1/refund/disbursements/${disbId}/reverse`, REVERSER, ADMIN, { reason: "paid to wrong account" });
    expect(again.statusCode).toBe(422);
    // a reversed disbursement can no longer be reconciled
    expect((await post(`/v1/refund/disbursements/${disbId}/reconcile`, RECONCILER, ADMIN)).statusCode).toBe(422);
  });

  it("the reconciler of a refund cannot reverse it, and a not-yet-completed disbursement cannot be reversed", async () => {
    const id = await approvedRequest();
    const disbId = await initiate(id);
    expect((await post(`/v1/refund/disbursements/${disbId}/reverse`, REVERSER, ADMIN, { reason: "too early to reverse" })).statusCode).toBe(422);
    expect((await post(`/v1/refund/disbursements/${disbId}/complete`, DISBURSER, ADMIN, { disbursementRef: "UTR-2" })).statusCode).toBe(202);
    await waitFor(async () => (await disb(disbId)).status === "completed");
    expect((await post(`/v1/refund/disbursements/${disbId}/reconcile`, RECONCILER, ADMIN)).statusCode).toBe(202);
    await waitFor(async () => (await disb(disbId)).reconciledAt !== null);
    const res = await post(`/v1/refund/disbursements/${disbId}/reverse`, RECONCILER, ADMIN, { reason: "self reversal attempt" });
    expect(res.statusCode).toBe(409);
    expect((await post(`/v1/refund/disbursements/${disbId}/reverse`, REVERSER, ADMIN, { reason: "legitimate reversal" })).statusCode).toBe(202);
  });

  it("after a reversal the payment can be refunded again (reversed no longer occupies the payment)", async () => {
    const ref = uniqRef("REREFUND");
    const id = await approvedRequest(ref);
    const disbId = await completedDisbursement(id);
    expect((await post("/v1/refund/requests", CREATOR, USER, createPayload(ref))).statusCode).toBe(409);
    await post(`/v1/refund/disbursements/${disbId}/reverse`, REVERSER, ADMIN, { reason: "bank returned the funds" });
    await waitFor(async () => (await statusOf(id)) === "reversed");
    expect((await post("/v1/refund/requests", CREATOR, USER, createPayload(ref))).statusCode).toBe(202);
  });
});

// ------------------------------------------------------------------ F1 race
describe("DEF-08 race: reconcile vs reverse on one completed, unreconciled payout", () => {
  const cmd = (type: string, actor: string, id: string, extra: Json = {}) => ({
    messageId: randomUUID(), type, tenantId: TENANT_A, actorId: actor,
    correlationId: randomUUID(), schemaVersion: "1.0", payload: { id, tenantId: TENANT_A, ...extra },
  });
  const reconciledEvents = async (disbId: string): Promise<number> =>
    sqlClient.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${TENANT_A}, true)`;
      const rows = await tx.unsafe(
        `SELECT 1 FROM _outbox.messages WHERE event_type = 'refund.reconciliation.reconciled' AND payload->>'disbursementId' = $1`, [disbId]);
      return rows.length;
    });

  it("reverse commits first: the later reconcile is a no-op (no reconciled stamp, no reconciled event)", async () => {
    const id = await approvedRequest();
    const disbId = await completedDisbursement(id);
    // Topics have no cross-ordering, so force the losing interleaving: reverse commits, THEN the stale
    // reconcile (accepted earlier, passed the route's canReconcile) is consumed.
    await queue.publish(COMMANDS.reverseDisbursement, cmd(COMMANDS.reverseDisbursement, REVERSER, disbId, { reason: "race: reverse first" }));
    await drainQueue();
    await queue.publish(COMMANDS.reconcile, cmd(COMMANDS.reconcile, RECONCILER, disbId));
    await drainQueue();
    const d = await disb(disbId);
    expect(d.status).toBe("reversed");
    expect(d.reconciledAt).toBeNull();
    expect(await statusOf(id)).toBe("reversed");
    expect(await reconciledEvents(disbId)).toBe(0);
  });

  it("both published together (either may win): state is always consistent and reconciled event <=> reconciled stamp", async () => {
    const id = await approvedRequest();
    const disbId = await completedDisbursement(id);
    await queue.publish(COMMANDS.reconcile, cmd(COMMANDS.reconcile, RECONCILER, disbId));
    await queue.publish(COMMANDS.reverseDisbursement, cmd(COMMANDS.reverseDisbursement, REVERSER, disbId, { reason: "race: concurrent" }));
    await drainQueue();
    const d = await disb(disbId);
    expect(d.status).toBe("reversed");
    expect(await statusOf(id)).toBe("reversed");
    expect(await reconciledEvents(disbId)).toBe(d.reconciledAt ? 1 : 0);
  });
});
