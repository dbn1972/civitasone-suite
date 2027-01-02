import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { publishCommand, type Accepted } from "../../shared/publish.js";
import { COMMANDS } from "../../topics.js";
import type { SubmitPreferenceBody, CounselBody, DrawBody } from "./validators.js";

export async function submitPreference(ctx: RequestContext, body: SubmitPreferenceBody): Promise<Accepted & { id: string }> {
  const id = randomUUID();
  return { ...(await publishCommand(ctx, COMMANDS.submitPreference, { id, ...body })), id };
}

export const counselPreference = (ctx: RequestContext, id: string, body: CounselBody): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.counselPreference, { id, ...body });

export async function executeDraw(ctx: RequestContext, body: DrawBody): Promise<Accepted & { id: string }> {
  const id = randomUUID();
  return { ...(await publishCommand(ctx, COMMANDS.executeDraw, { id, ...body })), id };
}
