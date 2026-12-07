import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { REFUND_ROLES } from "../../shared/roles.js";
import { isPiiKeyConfigured, maskName, maskPhone } from "../../shared/pii-crypto.js";
import { cache } from "../../shared/infra.js";
import * as repo from "./repo.js";
import * as commands from "./commands.js";
import * as payments from "./payments.js";
import { canTransition, validateRefundAmount } from "./domain.js";
import type { RefundRequestRow } from "./schema.js";

/**
 * DEF-12: applicant name/phone are sealed at rest; no read path returns them
 * in the clear. Name shows initials only, phone the last 4 digits.
 */
function present(row: RefundRequestRow): RefundRequestRow {
  return { ...row, applicantName: maskName(row.applicantName), applicantPhone: maskPhone(row.applicantPhone) };
}

// Reject a client-supplied envelope: a caller must not be able to smuggle a value
// that looks sealed (it would be stored as-is and could never be decrypted/masked).
const notEnvelope = (v: string): boolean => !v.trim().toLowerCase().startsWith("enc:");

// Positive integer, no sign/decimal/exponent/leading zero, capped at 18 digits
// (safely under bigint's 19-digit max) so a malformed or absurd value fails
// fast at the route boundary instead of throwing inside BigInt() deep inside
// an async consumer transaction — which would look like a fake-success 202
// followed by a silently dead-lettered command.
const MINOR_AMOUNT = z.string().regex(/^[1-9]\d{0,17}$/, "must be a positive integer string (minor units)");

const createBody = z.object({
  applicantName: z.string().min(1).max(256).refine(notEnvelope, { message: "applicantName must be plain text" }),
  applicantPhone: z.string().min(10).max(15).refine(notEnvelope, { message: "applicantPhone must be plain text" }),
  originalServiceType: z.string().min(1).max(64),
  // DEF-15: the receipt id of the original payment (revenue.receipt.captured). Validated against
  // refund.original_payments; the authoritative original amount comes from that record, so
  // originalAmountMinor is optional and, when supplied, must match it.
  originalTransactionRef: z.string().trim().min(1).max(128),
  originalAmountMinor: MINOR_AMOUNT.optional(),
  refundAmountMinor: MINOR_AMOUNT,
  refundReason: z.enum(["overpayment", "cancellation", "deposit_return", "duplicate_payment", "other"]),
  description: z.string().optional(),
  documents: z.array(z.object({
    docType: z.string(),
    fileId: z.string().uuid(),
    uploadedAt: z.string().datetime(),
  })).optional(),
});

const listQuery = z.object({
  status: z.string().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});

const idParam = z.object({ id: z.string().uuid() });

export async function requestRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/refund/requests", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REFUND_ROLES);
    const body = createBody.parse(req.body);

    // DEF-12: fail closed -- never accept PII we cannot seal.
    if (!isPiiKeyConfigured()) {
      throw new HttpError(503, "ENCRYPTION_UNAVAILABLE", "PII encryption key is not configured; refund request cannot be created");
    }

    // DEF-15: validate against the REAL original payment (revenue receipt projection), not the
    // caller's say-so. A missing record is a rejection: nothing proves the money was ever collected.
    const payment = await payments.findPayment(ctx.tenantId, body.originalTransactionRef);
    if (!payment) {
      throw new HttpError(
        422,
        "ORIGINAL_PAYMENT_NOT_FOUND",
        "originalTransactionRef does not match a captured payment for this tenant",
      );
    }
    if (body.originalAmountMinor !== undefined && BigInt(body.originalAmountMinor) !== payment.amountMinor) {
      throw new HttpError(
        422,
        "ORIGINAL_AMOUNT_MISMATCH",
        `originalAmountMinor does not match the captured payment (${payment.amountMinor})`,
      );
    }

    // FIN-1 + DEF-15: refund must be > 0 and cannot exceed the REAL payment amount.
    const refundAmountMinor = BigInt(body.refundAmountMinor);
    if (!validateRefundAmount(refundAmountMinor, payment.amountMinor)) {
      throw new HttpError(
        422,
        "REFUND_AMOUNT_INVALID",
        "refundAmountMinor must be greater than 0 and cannot exceed the original payment amount",
      );
    }

    // DEF-15: duplicate / cumulative over-refund guard. At most one live refund per payment
    // (also enforced by a partial unique index), so a second request cannot push the total
    // refunded past the payment.
    const live = await repo.findLiveByOriginalRefRead(ctx.tenantId, body.originalTransactionRef);
    if (live) {
      throw new HttpError(
        409,
        "DUPLICATE_REFUND",
        `This payment already has a live refund request (${live.requestNumber}, status ${live.status})`,
      );
    }
    return reply.code(202).send(await commands.createRequest(ctx, { ...body, originalAmountMinor: payment.amountMinor.toString() }));
  });

  app.get("/v1/refund/requests", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REFUND_ROLES);
    const q = listQuery.parse(req.query);
    const { rows, total } = await repo.list(ctx.tenantId, q);
    return reply.send({
      data: rows.map(present),
      meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total },
    });
  });

  app.get("/v1/refund/requests/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REFUND_ROLES);
    const { id } = idParam.parse(req.params);
    const row = await cache.getOrLoad(repo.cacheKey(ctx.tenantId, id), () => repo.findById(id, ctx.tenantId));
    if (!row) throw new HttpError(404, "REQUEST_NOT_FOUND", "Refund request not found");
    return reply.send({ data: present(row) });
  });

  app.post("/v1/refund/requests/:id/submit", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REFUND_ROLES);
    const { id } = idParam.parse(req.params);
    const existing = await repo.findById(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "REQUEST_NOT_FOUND", "Refund request not found");
    if (!canTransition(existing.status, "under_review")) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot submit request in status '${existing.status}'`);
    }
    return reply.code(202).send(await commands.submitRequest(ctx, id));
  });

  app.post("/v1/refund/requests/:id/withdraw", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, REFUND_ROLES);
    const { id } = idParam.parse(req.params);
    const existing = await repo.findById(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "REQUEST_NOT_FOUND", "Refund request not found");
    if (!canTransition(existing.status, "withdrawn")) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot withdraw request in status '${existing.status}'`);
    }
    return reply.code(202).send(await commands.withdrawRequest(ctx, id));
  });
}
