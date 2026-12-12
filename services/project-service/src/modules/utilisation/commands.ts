import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { HttpError } from "../../shared/context.js";
import { assertUcExpenditureWithinReleased, DomainError } from "./domain.js";
import type { SubmitUcBody } from "./validators.js";

export type Accepted = { id: string; status: string; correlationId: string };

export async function submitUc(ctx: RequestContext, schemeId: string, body: SubmitUcBody): Promise<Accepted> {
  // DEF-56: refuse a UC whose expenditure exceeds the release synchronously (422)
  // instead of 202 + a silent ucExpenditureExceeded event the user never sees.
  try {
    assertUcExpenditureWithinReleased(BigInt(body.releasedMinor), BigInt(body.expenditureMinor));
  } catch (err) {
    if (err instanceof DomainError) throw new HttpError(422, err.code, err.message);
    throw err;
  }
  const id = randomUUID();
  await queue.publish(COMMANDS.ucSubmit, {
    messageId: id, type: COMMANDS.ucSubmit,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, schemeId, submittedBy: ctx.actorId, ...body },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "uc", schemeId));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}
