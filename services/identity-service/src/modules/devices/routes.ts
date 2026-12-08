import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  deviceRegisterRequestSchema,
  deviceRegisterResponseSchema,
  stepUpResponseSchema,
} from "@civitasone/schemas/identity";
import { sendValidated } from "@civitasone/schemas/validate";
import { resolveContext } from "../../shared/context.js";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import * as repo from "./repo.js";

export async function deviceRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/devices/register", async (req, reply) => {
    const ctx = resolveContext(req);
    const body = deviceRegisterRequestSchema.parse(req.body);
    const trustToken = repo.mintTrustToken(body.deviceId, ctx.actorId);
    await queue.publish(COMMANDS.deviceUpsert, {
      messageId: randomUUID(),
      type: COMMANDS.deviceUpsert,
      tenantId: ctx.tenantId,
      actorId: ctx.actorId,
      correlationId: ctx.correlationId,
      schemaVersion: "1.0",
      payload: {
        id: body.deviceId,
        tenantId: ctx.tenantId,
        userId: ctx.actorId,
        platform: body.platform,
        label: body.label,
        fingerprint: body.fingerprint,
        // FQ12-SEC: only the hash travels on the queue and reaches the DB;
        // the token itself is returned to the device once, below.
        trustTokenHash: repo.hashTrustToken(trustToken),
        trustLevel: "recognized",
      },
    });
    return reply.code(202).send(
      deviceRegisterResponseSchema.parse({
        deviceId: body.deviceId,
        trustToken,
        trustLevel: "recognized",
      }),
    );
  });

  app.post("/v1/devices/step-up", async (req, reply) => {
    const ctx = resolveContext(req);
    const headers = z.object({
      "x-device-id": z.string().uuid(),
      "x-device-trust-token": z.string().min(8),
    }).parse({
      "x-device-id": req.headers["x-device-id"],
      "x-device-trust-token": req.headers["x-device-trust-token"],
    });
    const device = await repo.findDevice(ctx.tenantId, headers["x-device-id"], ctx.actorId);
    if (!device || !repo.trustTokenMatches(device.trustTokenHash, headers["x-device-trust-token"])) {
      return reply.code(403).send({ code: "DEVICE_NOT_TRUSTED", message: "device verification failed" });
    }
    // DEF-23: persist (hash only) so guarded routes can validate the token later.
    const issued = await repo.issueStepUpToken(ctx.tenantId, ctx.actorId, headers["x-device-id"]);
    sendValidated(reply, stepUpResponseSchema, { stepUpToken: issued.token, expiresAt: issued.expiresAt.toISOString() });
  });
}
