/**
 * DEF-23: enforce step-up auth at a guarded route. The x-step-up-token header must be a token this service issued
 * (POST /v1/devices/step-up), persisted (hash only), unexpired, and bound to the caller's tenant + user + device
 * (the x-device-id header must equal the device the token was issued to).
 * Fails closed: missing/unknown/expired/other-user token -> 401 STEP_UP_REQUIRED.
 */
import type { FastifyRequest } from "fastify";
import type { RequestContext } from "@civitasone/types";
import { HttpError } from "./context.js";
import { validateStepUpToken } from "../modules/devices/repo.js";

export async function requireStepUp(req: FastifyRequest, ctx: RequestContext): Promise<void> {
  const raw = req.headers["x-step-up-token"];
  const token = Array.isArray(raw) ? raw[0] : raw;
  const rawDevice = req.headers["x-device-id"];
  const deviceId = Array.isArray(rawDevice) ? rawDevice[0] : rawDevice;
  if (!(await validateStepUpToken(ctx.tenantId, ctx.actorId, deviceId, token))) {
    throw new HttpError(401, "STEP_UP_REQUIRED", "a valid, unexpired step-up token is required for this action");
  }
}
