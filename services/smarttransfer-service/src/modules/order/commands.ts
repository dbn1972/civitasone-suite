import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { publishCommand, type Accepted } from "../../shared/publish.js";
import { COMMANDS } from "../../topics.js";
import type { GenerateOrderBody } from "./validators.js";

export async function generateOrder(ctx: RequestContext, body: GenerateOrderBody): Promise<Accepted & { id: string }> {
  const id = randomUUID();
  return { ...(await publishCommand(ctx, COMMANDS.generateOrder, { id, ...body })), id };
}
export const approveOrder = (ctx: RequestContext, id: string): Promise<Accepted> => publishCommand(ctx, COMMANDS.approveOrder, { id });
export const rejectOrder = (ctx: RequestContext, id: string, reasonCode: string): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.rejectOrder, { id, reasonCode });
export const publishOrder = (ctx: RequestContext, id: string): Promise<Accepted> => publishCommand(ctx, COMMANDS.publishOrder, { id });
export const cancelOrder = (ctx: RequestContext, id: string, reasonCode: string): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.cancelOrder, { id, reasonCode });
