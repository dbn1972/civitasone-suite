import type { RequestContext } from "@civitasone/types";
import { publishCommand, type Accepted } from "../../shared/publish.js";
import { COMMANDS } from "../../topics.js";
import type { OverrideBody } from "./validators.js";

export const acceptAssignment = (ctx: RequestContext, id: string): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.acceptAssignment, { id });
export const overrideAssignment = (ctx: RequestContext, id: string, body: OverrideBody): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.overrideAssignment, { id, ...body });
export const lockAssignment = (ctx: RequestContext, id: string): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.lockAssignment, { id });
