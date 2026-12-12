/**
 * DEF-77 (G-08): POST /v1/notification/receipts — ingest a provider delivery/read receipt.
 *
 * Authenticated like every other notification route: provider status callbacks (Twilio, Meta, SES) reach the
 * platform through the gateway's provider-callback relay, which verifies the provider signature at the edge
 * and forwards the normalised receipt here under a service/admin token. The service never exposes an
 * unauthenticated write path to the delivery log.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { recordDeliveryReceipt } from "./service.js";

const RECEIPT_ROLES = ["notification_admin", "super_admin", "platform_admin", "tenant_admin"];

const receiptBody = z.object({
  provider: z.string().trim().min(1).max(32),
  providerStatus: z.string().trim().min(1).max(64),
  deliveryId: z.string().uuid().optional(),
  providerMessageId: z.string().trim().min(1).max(128).optional(),
  occurredAt: z.coerce.date().optional(),
  errorCode: z.string().trim().max(64).optional(),
}).refine((b) => b.deliveryId !== undefined || b.providerMessageId !== undefined, {
  message: "deliveryId or providerMessageId is required",
});

export async function receiptRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/notification/receipts", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, RECEIPT_ROLES);
    const body = receiptBody.parse(req.body);
    const out = await recordDeliveryReceipt(
      { tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId },
      body,
    );
    if (out.result === "unknown_delivery") throw new HttpError(404, "NOT_FOUND", "delivery not found");
    if (out.result === "unknown_status") throw new HttpError(422, "UNKNOWN_PROVIDER_STATUS", "unrecognised provider status");
    return reply.code(200).send(out);
  });
}
