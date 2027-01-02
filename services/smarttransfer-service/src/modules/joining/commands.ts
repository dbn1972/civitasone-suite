import type { RequestContext } from "@civitasone/types";
import { publishCommand, type Accepted } from "../../shared/publish.js";
import { COMMANDS } from "../../topics.js";
import type { RecordJoiningBody } from "./validators.js";

export const recordJoining = (ctx: RequestContext, body: RecordJoiningBody): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.recordJoining, { ...body });
