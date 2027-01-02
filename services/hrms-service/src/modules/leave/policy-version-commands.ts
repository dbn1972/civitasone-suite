import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import type { ProposeVersionBody } from "./policy-version-validators.js";

export type Accepted = { id: string; status: string; correlationId: string };
export interface ProposeVersionPayload extends Omit<ProposeVersionBody, "leaveTypeCode"> { id: string; leaveTypeCode: string }
export interface DecideVersionPayload { id: string; decision: "approve" | "reject"; note: string | null }

async function publish(ctx: RequestContext, topic: string, id: string, payload: Record<string, unknown>): Promise<Accepted> {
  await queue.publish(topic, {
    messageId: randomUUID(), type: topic,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload,
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/** Maker step: record a PENDING version. Nothing changes for any leave calculation until a different admin approves it. */
export async function proposeLeavePolicyVersion(ctx: RequestContext, body: ProposeVersionBody): Promise<Accepted> {
  const id = randomUUID();
  return publish(ctx, COMMANDS.leavePolicyVersionPropose, id, { id, ...body } satisfies ProposeVersionPayload);
}

export async function decideLeavePolicyVersion(ctx: RequestContext, id: string, decision: "approve" | "reject", note: string | null): Promise<Accepted> {
  return publish(ctx, COMMANDS.leavePolicyVersionDecide, id, { id, decision, note } satisfies DecideVersionPayload);
}
