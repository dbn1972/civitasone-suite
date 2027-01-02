import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { commandId } from "../../shared/idempotency.js";

export type Accepted = { id: string; status: string; correlationId: string };

async function publish(type: string, ctx: RequestContext, id: string, payload: Record<string, unknown>): Promise<Accepted> {
  await queue.publish(type, {
    messageId: commandId(ctx, `${type}:${id}`), type,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { tenantId: ctx.tenantId, ...payload },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/** Commands that create an entity mint its id here so the 202 can return it. */
const newId = (ctx: RequestContext, type: string): string => commandId(ctx, `${type}:id`);

export const createCadre = (ctx: RequestContext, body: Record<string, unknown>) => {
  const id = newId(ctx, COMMANDS.postCadreCreate);
  return publish(COMMANDS.postCadreCreate, ctx, id, { id, ...body });
};
export const propose = (ctx: RequestContext, body: Record<string, unknown>) => {
  const id = newId(ctx, COMMANDS.postPropose);
  return publish(COMMANDS.postPropose, ctx, id, { id, newPostId: newId(ctx, `${COMMANDS.postPropose}:post`), ...body });
};
export const approve = (ctx: RequestContext, id: string) => publish(COMMANDS.postApprove, ctx, id, { id });
export const reject = (ctx: RequestContext, id: string, remarks: string) => publish(COMMANDS.postReject, ctx, id, { id, remarks });
export const recordFilled = (ctx: RequestContext, postId: string, body: Record<string, unknown>) =>
  publish(COMMANDS.postFilledRecord, ctx, postId, { postId, ...body });
export const setCost = (ctx: RequestContext, postId: string, body: Record<string, unknown>) =>
  publish(COMMANDS.postCostSet, ctx, postId, { postId, ...body });
export const createRoster = (ctx: RequestContext, body: Record<string, unknown>) => {
  const id = newId(ctx, COMMANDS.rosterCreate);
  return publish(COMMANDS.rosterCreate, ctx, id, { id, ...body });
};
export const pointAction = (ctx: RequestContext, topic: string, rosterId: string, pointNo: number, body: Record<string, unknown>) =>
  publish(topic, ctx, `${rosterId}:${pointNo}`, { rosterId, pointNo, ...body });
