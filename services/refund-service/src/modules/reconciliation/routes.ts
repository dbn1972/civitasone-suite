import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { DISBURSER_ROLES, STAFF_READ_ROLES } from "../../shared/roles.js";
import * as repo from "./repo.js";
import * as commands from "./commands.js";
import * as reqRepo from "../requests/repo.js";
import { isPiiKeyConfigured, maskAccountNumber } from "../../shared/pii-crypto.js";
import type { DisbursementRow } from "./schema.js";
import { canComplete, canFail, canReconcile, canReverse } from "./domain.js";
import { loadActors, sodViolation, type Stage } from "./sod.js";
import type { RefundRequestRow } from "../requests/schema.js";

/** DEF-08: 409 when the caller already held an earlier stage of this refund. */
async function assertSeparationOfDuties(
  stage: Stage,
  actorId: string,
  request: RefundRequestRow,
  disb?: DisbursementRow | null,
): Promise<void> {
  const why = sodViolation(stage, actorId, await loadActors(request, disb));
  if (why) {
    throw new HttpError(
      409,
      "SEPARATION_OF_DUTIES",
      `Segregation of duties: this step cannot be performed by ${why}`,
    );
  }
}

// See requests/routes.ts MINOR_AMOUNT: same shape, same reasoning (Zod-layer
// numeric validation so a malformed value 400s at the route instead of
// throwing inside BigInt() deep inside the async consumer transaction).
const MINOR_AMOUNT = z.string().regex(/^[1-9]\d{0,17}$/, "must be a positive integer string (minor units)");

const initiateBody = z.object({
  requestId: z.string().uuid(),
  bankAccountDetails: z.object({
    // Reject a client-supplied envelope: commands.ts skips sealing anything that already looks
    // encrypted, so an "enc:" value would be stored as-is (and could not be decrypted/masked).
    accountNumber: z.string().min(1).refine((v) => !v.trim().toLowerCase().startsWith("enc:"), {
      message: "accountNumber must be a plain account number",
    }),
    ifscCode: z.string().min(1),
    accountHolderName: z.string().min(1),
    bankName: z.string().optional(),
  }),
  disbursedAmountMinor: MINOR_AMOUNT,
});

const completeBody = z.object({ disbursementRef: z.string().min(1) });
const failBody = z.object({ reason: z.string().min(1) });
const reverseBody = z.object({ reason: z.string().trim().min(5).max(1000) });

/** Never return the bank account number: callers get the last 4 digits only. */
function redactDisbursement(row: DisbursementRow): DisbursementRow {
  return {
    ...row,
    bankAccountDetails: { ...row.bankAccountDetails, accountNumber: maskAccountNumber(row.bankAccountDetails.accountNumber) },
  };
}

const idParam = z.object({ id: z.string().uuid() });

/** complete/fail are part of the DISBURSE stage: same bar as initiating one. */
async function assertDisbursementActorAllowed(actorId: string, tenantId: string, disb: DisbursementRow): Promise<void> {
  const request = await reqRepo.findById(disb.requestId, tenantId);
  if (!request) throw new HttpError(404, "REQUEST_NOT_FOUND", "Refund request not found");
  await assertSeparationOfDuties("disburse", actorId, request);
}

export async function reconciliationRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/refund/disbursements", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DISBURSER_ROLES);
    const body = initiateBody.parse(req.body);
    const request = await reqRepo.findById(body.requestId, ctx.tenantId);
    if (!request) throw new HttpError(404, "REQUEST_NOT_FOUND", "Refund request not found");

    // FIN-4: a disbursement can also be (re-)initiated from a request that's
    // "failed" — see requests/domain.ts VALID_TRANSITIONS (failed -> processing)
    // — so a bad IFSC code / bounced transfer isn't a permanent dead end.
    if (request.status !== "approved" && request.status !== "failed") {
      throw new HttpError(422, "INVALID_STATUS", `Cannot disburse for request in status '${request.status}'`);
    }
    // DEF-08: whoever created or approved the refund cannot also pay it out.
    await assertSeparationOfDuties("disburse", ctx.actorId, request);

    // FIN-3 / double-disbursement guard: refuse a second disbursement while
    // one is already active (initiated/processing/completed) for this
    // request. `repo.findActiveByRequest` existed in spirit (as the old,
    // never-called `findByRequest`) but nothing ever checked it — a request
    // could previously accumulate more than one disbursement, including two
    // that both ran to completion/failure independently and left the parent
    // request's status flip-flopping between "refunded" and "failed"
    // depending on which one's terminal event was processed last.
    const existingActive = await repo.findActiveByRequest(body.requestId, ctx.tenantId);
    if (existingActive) {
      throw new HttpError(
        409,
        "DISBURSEMENT_ALREADY_ACTIVE",
        `An active disbursement already exists for this request (id=${existingActive.id}, status=${existingActive.status})`,
      );
    }

    // FIN-1 (disbursement side): the disbursed amount must never exceed the
    // approved refund amount on the request. Previously `disbursedAmountMinor`
    // was a fully caller-supplied figure with no bound anywhere in the route,
    // command, or consumer — a disbursement could be initiated for any
    // amount regardless of what was actually approved.
    const disbursedAmountMinor = BigInt(body.disbursedAmountMinor);
    const approvedCeiling = BigInt(request.refundAmountMinor);
    if (disbursedAmountMinor <= 0n || disbursedAmountMinor > approvedCeiling) {
      throw new HttpError(
        422,
        "DISBURSEMENT_AMOUNT_INVALID",
        `disbursedAmountMinor must be greater than 0 and cannot exceed the approved refund amount (${approvedCeiling})`,
      );
    }

    if (!isPiiKeyConfigured()) {
      // Fail closed: never fall back to storing the account number in cleartext.
      throw new HttpError(503, "ENCRYPTION_UNAVAILABLE", "PII encryption key is not configured; disbursement cannot be initiated");
    }
    return reply.code(202).send(
      await commands.initiateDisbursement(ctx, body.requestId, body.bankAccountDetails, body.disbursedAmountMinor),
    );
  });

  app.get("/v1/refund/disbursements/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, STAFF_READ_ROLES);
    const { id } = idParam.parse(req.params);
    const row = await repo.findById(id, ctx.tenantId);
    if (!row) throw new HttpError(404, "DISBURSEMENT_NOT_FOUND", "Disbursement not found");
    return reply.send({ data: redactDisbursement(row) });
  });

  app.post("/v1/refund/disbursements/:id/complete", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DISBURSER_ROLES);
    const { id } = idParam.parse(req.params);
    const body = completeBody.parse(req.body);
    const existing = await repo.findById(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "DISBURSEMENT_NOT_FOUND", "Disbursement not found");
    if (!canComplete(existing.status)) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot complete disbursement in status '${existing.status}'`);
    }
    await assertDisbursementActorAllowed(ctx.actorId, ctx.tenantId, existing);
    return reply.code(202).send(await commands.completeDisbursement(ctx, id, body.disbursementRef));
  });

  app.post("/v1/refund/disbursements/:id/fail", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DISBURSER_ROLES);
    const { id } = idParam.parse(req.params);
    const body = failBody.parse(req.body);
    const existing = await repo.findById(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "DISBURSEMENT_NOT_FOUND", "Disbursement not found");
    if (!canFail(existing.status)) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot fail disbursement in status '${existing.status}'`);
    }
    await assertDisbursementActorAllowed(ctx.actorId, ctx.tenantId, existing);
    return reply.code(202).send(await commands.failDisbursement(ctx, id, body.reason));
  });

  app.post("/v1/refund/disbursements/:id/reconcile", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DISBURSER_ROLES);
    const { id } = idParam.parse(req.params);
    const existing = await repo.findById(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "DISBURSEMENT_NOT_FOUND", "Disbursement not found");
    if (!canReconcile(existing.status)) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot reconcile disbursement in status '${existing.status}'`);
    }
    // FIN-5: canReconcile() only looks at `status`, which reconcile() itself
    // never changes — so nothing previously stopped /reconcile from being
    // called any number of times on the same disbursement, each call
    // silently overwriting reconciled_at/reconciled_by.
    if (existing.reconciledAt) {
      throw new HttpError(
        409,
        "ALREADY_RECONCILED",
        `Disbursement was already reconciled at ${existing.reconciledAt.toISOString()}`,
      );
    }
    const request = await reqRepo.findById(existing.requestId, ctx.tenantId);
    if (!request) throw new HttpError(404, "REQUEST_NOT_FOUND", "Refund request not found");
    // DEF-08: reconciliation is the independent check on the payout -- not the approver,
    // the request creator, nor whoever initiated/completed the disbursement.
    await assertSeparationOfDuties("reconcile", ctx.actorId, request, existing);
    return reply.code(202).send(await commands.reconcile(ctx, id));
  });

  // DEF-08: reversal of a completed payout (e.g. paid to the wrong account / clawed back).
  // completed -> reversed on the disbursement and refunded -> reversed on the request; the
  // payment becomes refundable again (migration 0006 excludes "reversed" from the one-live-
  // refund-per-payment index). Maker-checker: the reverser must have held no earlier stage.
  app.post("/v1/refund/disbursements/:id/reverse", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DISBURSER_ROLES);
    const { id } = idParam.parse(req.params);
    const body = reverseBody.parse(req.body);
    const existing = await repo.findById(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "DISBURSEMENT_NOT_FOUND", "Disbursement not found");
    if (!canReverse(existing.status)) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot reverse disbursement in status '${existing.status}'`);
    }
    const request = await reqRepo.findById(existing.requestId, ctx.tenantId);
    if (!request) throw new HttpError(404, "REQUEST_NOT_FOUND", "Refund request not found");
    if (request.status !== "refunded") {
      throw new HttpError(422, "INVALID_STATUS", `Cannot reverse a refund in status '${request.status}'`);
    }
    await assertSeparationOfDuties("reverse", ctx.actorId, request, existing);
    return reply.code(202).send(await commands.reverseDisbursement(ctx, id, body.reason));
  });
}
