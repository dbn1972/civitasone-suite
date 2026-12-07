import { randomUUID } from "node:crypto";
import { idempotentId } from "@civitasone/auth";
import type { RequestContext } from "@civitasone/types";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { HttpError } from "../../shared/context.js";
import * as repo from "./repo.js";
import type { CreateSchemeBody, CreateComponentBody, CreateFundReleaseBody, DisburseBody, ApproveFundReleaseBody, ReturnFundReleaseBody } from "./validators.js";

export type Accepted = { id: string; status: string; correlationId: string };

export async function createScheme(ctx: RequestContext, body: CreateSchemeBody): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.schemeCreate, {
    messageId: id, type: COMMANDS.schemeCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function createComponent(ctx: RequestContext, schemeId: string, body: CreateComponentBody): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.schemeComponentCreate, {
    messageId: id, type: COMMANDS.schemeComponentCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, schemeId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function createFundRelease(ctx: RequestContext, schemeId: string, body: CreateFundReleaseBody): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.fundReleaseCreate, {
    messageId: id, type: COMMANDS.fundReleaseCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, schemeId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function disburseFundRelease(ctx: RequestContext, schemeId: string, rId: string, body: DisburseBody): Promise<Accepted> {
  // GAP2-PROJECTS-FUND-RELEASES-07: separation of duties — the actor who
  // created the fund release may not disburse it. Enforced here synchronously
  // (returns 403 SOD_VIOLATION before any command is published) and again in
  // the consumer transaction as defence in depth. Mirrors grant-service's
  // submitDisbursementForApproval SoD guard.
  const release = await repo.findFundReleaseById(rId, ctx.tenantId);
  if (!release) throw new HttpError(404, "NOT_FOUND", "fund release not found");
  if (release.createdBy && release.createdBy === ctx.actorId) {
    throw new HttpError(403, "SOD_VIOLATION", "the actor who created a fund release may not disburse it (separation of duties)");
  }
  await queue.publish(COMMANDS.fundReleaseDisburse, {
    // Money-out: deterministic messageId so a double-submit / retry is deduped
    // by the consumer's markProcessed. Honours x-idempotency-key when sent,
    // otherwise scopes to the release (a release is disbursed at most once).
    messageId: idempotentId({ idempotencyKey: ctx.idempotencyKey ?? `fund-release-disburse:${rId}`, tenantId: ctx.tenantId }),
    type: COMMANDS.fundReleaseDisburse,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { rId, tenantId: ctx.tenantId, schemeId, ...body },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "scheme", schemeId));
  return { id: rId, status: "accepted", correlationId: ctx.correlationId };
}

async function loadPendingForDecision(ctx: RequestContext, rId: string) {
  // DEF-28 maker-checker: synchronous guard (404 / 409 / 403 SOD_VIOLATION) before any command is published.
  const release = await repo.findFundReleaseById(rId, ctx.tenantId);
  if (!release) throw new HttpError(404, "NOT_FOUND", "fund release not found");
  if (release.status !== "pending") {
    throw new HttpError(409, "FUND_RELEASE_NOT_PENDING", `fund release status is '${release.status}', only a pending release can be approved or returned`);
  }
  if (release.createdBy && release.createdBy === ctx.actorId) {
    throw new HttpError(403, "SOD_VIOLATION", "the actor who requested a fund release may not approve or return it (separation of duties)");
  }
  return release;
}

export async function approveFundRelease(ctx: RequestContext, schemeId: string, rId: string, body: ApproveFundReleaseBody): Promise<Accepted> {
  await loadPendingForDecision(ctx, rId);
  await queue.publish(COMMANDS.fundReleaseApprove, {
    messageId: idempotentId({ idempotencyKey: ctx.idempotencyKey ?? `fund-release-approve:${rId}`, tenantId: ctx.tenantId }),
    type: COMMANDS.fundReleaseApprove,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { rId, tenantId: ctx.tenantId, schemeId, ...body },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "scheme", schemeId));
  return { id: rId, status: "accepted", correlationId: ctx.correlationId };
}

export async function returnFundRelease(ctx: RequestContext, schemeId: string, rId: string, body: ReturnFundReleaseBody): Promise<Accepted> {
  await loadPendingForDecision(ctx, rId);
  await queue.publish(COMMANDS.fundReleaseReturn, {
    messageId: idempotentId({ idempotencyKey: ctx.idempotencyKey ?? `fund-release-return:${rId}`, tenantId: ctx.tenantId }),
    type: COMMANDS.fundReleaseReturn,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { rId, tenantId: ctx.tenantId, schemeId, ...body },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "scheme", schemeId));
  return { id: rId, status: "accepted", correlationId: ctx.correlationId };
}
