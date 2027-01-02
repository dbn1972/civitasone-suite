import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { publishCommand, type Accepted } from "../../shared/publish.js";
import { COMMANDS } from "../../topics.js";
import type { CreateRequestBody } from "./validators.js";

/** POST /v1/smarttransfer/requests → command `smarttransfer.request.create` → 202. The entity id is generated here. */
export async function createRequest(ctx: RequestContext, body: CreateRequestBody): Promise<Accepted & { id: string }> {
  const id = randomUUID();
  const accepted = await publishCommand(ctx, COMMANDS.createRequest, { id, ...body });
  return { ...accepted, id };
}

export const submitRequest = (ctx: RequestContext, id: string): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.submitRequest, { id });

export const validateRequest = (ctx: RequestContext, id: string): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.validateRequest, { id });
