import type { RequestContext } from "@civitasone/types";
import { publishCommand, type Accepted } from "../../shared/publish.js";
import { COMMANDS } from "../../topics.js";
import type { RecordRelievingBody } from "./validators.js";

export const recordRelieving = (ctx: RequestContext, body: RecordRelievingBody): Promise<Accepted> =>
  publishCommand(ctx, COMMANDS.recordRelieving, { ...body });
