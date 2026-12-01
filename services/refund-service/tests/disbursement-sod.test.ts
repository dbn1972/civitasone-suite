/**
 * DEF-08 regression: segregation of duties between APPROVE and DISBURSE.
 * Initiate/complete/fail/reconcile share one ADMIN_ROLES set, so an officer who
 * approved a refund could previously also disburse and reconcile it. Now the
 * approver (any level) is refused 409 SELF_DISBURSEMENT_FORBIDDEN on every
 * disbursement action, while an officer who never approved it may proceed.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { registerRequestConsumers } from "../src/modules/requests/consumer.js";
import { registerProcessingConsumers } from "../src/modules/processing/consumer.js";
import { registerReconciliationConsumers } from "../src/modules/reconciliation/consumer.js";
import { hdr, drainQueue, waitFor, TENANT_A } from "./support.js";

let app: FastifyInstance;
const CREATOR = "d5555555-0000-4000-8000-00000000000c";
const CHECKER = "d5555555-0000-4000-8000-00000000000a";
const AUTHORIZER = "d5555555-0000-4000-8000-00000000000b";
const DISBURSER = "d5555555-0000-4000-8000-00000000000d";
const ROLES = ["refund_admin", "refund_approver", "super_admin"];
const bank = { accountNumber: "123456789012", ifscCode: "SBIN0001234", accountHolderName: "SoD Test" };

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

const status = async (id: string) =>
  ((await app.inject({ method: "GET", url: `/v1/refund/requests/${id}`, headers: hdr() })).json() as { data: { status: string } }).data.status;

async function approvedRequest(): Promise<string> {
  const create = await app.inject({
    method: "POST", url: "/v1/refund/requests", headers: hdr(CREATOR, TENANT_A, ROLES),
    payload: { applicantName: "SoD Disburse", applicantPhone: "9876500011", originalServiceType: "trade_licence",
      originalTransactionRef: "TXN-SOD-D", originalAmountMinor: "500000", refundAmountMinor: "500000", refundReason: "overpayment" },
  });
  const { id } = create.json() as { id: string };
  await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/refund/requests/${id}`, headers: hdr() })).statusCode === 200);
  await app.inject({ method: "POST", url: `/v1/refund/requests/${id}/submit`, headers: hdr() });
  await waitFor(async () => (await status(id)) === "under_review");
  for (const [actor, level] of [[CHECKER, 1], [AUTHORIZER, 2]] as const) {
    const r = await app.inject({ method: "POST", url: "/v1/refund/processing/approve", headers: hdr(actor, TENANT_A, ROLES), payload: { requestId: id, level } });
    expect(r.statusCode).toBe(202);
    await drainQueue();
  }
  await waitFor(async () => (await status(id)) === "approved");
  return id;
}

describe("refund disbursement — approve vs disburse segregation of duties (DEF-08)", () => {
  it("refuses both approvers on initiate; a distinct officer can initiate, and approvers cannot complete/fail/reconcile", async () => {
    const id = await approvedRequest();
    const payload = { requestId: id, bankAccountDetails: bank, disbursedAmountMinor: "500000" };

    for (const approver of [CHECKER, AUTHORIZER]) {
      const res = await app.inject({ method: "POST", url: "/v1/refund/disbursements", headers: hdr(approver, TENANT_A, ROLES), payload });
      expect(res.statusCode).toBe(409);
      expect((res.json() as { code: string }).code).toBe("SELF_DISBURSEMENT_FORBIDDEN");
    }
    await drainQueue();
    expect(await status(id)).toBe("approved"); // nothing was initiated

    const ok = await app.inject({ method: "POST", url: "/v1/refund/disbursements", headers: hdr(DISBURSER, TENANT_A, ROLES), payload });
    expect(ok.statusCode).toBe(202);
    const { id: disbId } = ok.json() as { id: string };
    await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/refund/disbursements/${disbId}`, headers: hdr() })).statusCode === 200);

    for (const [path, body] of [["complete", { disbursementRef: "UTR-1" }], ["fail", { reason: "x" }], ["reconcile", undefined]] as const) {
      const res = await app.inject({ method: "POST", url: `/v1/refund/disbursements/${disbId}/${path}`, headers: hdr(CHECKER, TENANT_A, ROLES), ...(body ? { payload: body } : {}) });
      expect(res.statusCode).toBe(409);
      expect((res.json() as { code: string }).code).toBe("SELF_DISBURSEMENT_FORBIDDEN");
    }

    const done = await app.inject({ method: "POST", url: `/v1/refund/disbursements/${disbId}/complete`, headers: hdr(DISBURSER, TENANT_A, ROLES), payload: { disbursementRef: "UTR-1" } });
    expect(done.statusCode).toBe(202);
  });
});
