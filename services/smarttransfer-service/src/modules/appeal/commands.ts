import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { publishCommand, type Accepted } from "../../shared/publish.js";
import { COMMANDS } from "../../topics.js";
import type { SubmitAppealBody, DecideAppealBody } from "./validators.js";

export async function submitAppeal(ctx: RequestContext, body: SubmitAppealBody): Promise<Accepted & { id: string }> {
  const id = randomUUID();
  return { ...(await publishCommand(ctx, COMMANDS.submitAppeal, { id, ...body })), id };
}

export async function decideAppeal(ctx: RequestContext, id: string, body: DecideAppealBody): Promise<Accepted & { reorderId: string }> {
  const reorderId = randomUUID();
  return { ...(await publishCommand(ctx, COMMANDS.decideAppeal, { id, reorderId, ...body })), reorderId };
}
