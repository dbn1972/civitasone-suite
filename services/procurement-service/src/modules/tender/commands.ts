import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { HttpError } from "../../shared/context.js";
import * as repo from "./repo.js";
import { db } from "../../shared/db.js";
import * as blacklistRepo from "../vendor-blacklist/repo.js";
import * as docsRepo from "./docs-repo.js";
import { assertDistinctMakerChecker, assertTechEvaluatorDistinct, DomainError } from "./domain.js";
import { assertModeAllowedForValue, modeForTenderType, GfrModeError } from "../gfr/mode-bands.js";
import type { CreateTenderBody, SubmitBidBody, TechEvaluateBody, AwardTenderBody } from "./validators.js";

export type Accepted = { id: string; status: string; correlationId: string };

export async function createTender(ctx: RequestContext, body: CreateTenderBody): Promise<Accepted> {
  // GAP-PROCUREMENT-TENDERS-NEW-06: reject a bid-closing date in the past
  // synchronously (422) rather than minting a draft that can never accept a bid.
  // bidClosingDate is a 'YYYY-MM-DD' calendar date; the last valid instant is
  // end-of-day UTC on that date.
  const closeMs = Date.parse(`${body.bidClosingDate}T23:59:59.999Z`);
  if (!Number.isFinite(closeMs)) {
    throw new HttpError(422, "INVALID_CLOSING_DATE", `bid closing date '${body.bidClosingDate}' is not a valid date`);
  }
  if (Date.now() > closeMs) {
    throw new HttpError(422, "CLOSING_DATE_PAST", `bid closing date ${body.bidClosingDate} is in the past`);
  }
  // GAP-PROCUREMENT-TENDERS-NEW-04: an opening date, if given, must be on/after
  // the closing date.
  if (body.openingDate && body.openingDate < body.bidClosingDate) {
    throw new HttpError(422, "INVALID_OPENING_DATE", `opening date ${body.openingDate} is before closing date ${body.bidClosingDate}`);
  }

  // GFR mode-bands: reject a tender type that violates the value band for the
  // estimated value synchronously with 400 (e.g. single-rigour mode below the
  // band floor). Mirrors the SoD synchronous-reject pattern. Money is paise.
  try {
    assertModeAllowedForValue(modeForTenderType(body.type), BigInt(body.estimatedMinor));
  } catch (err) {
    if (err instanceof GfrModeError) throw new HttpError(400, err.code, err.message);
    throw err;
  }

  const id = randomUUID();
  await queue.publish(COMMANDS.tenderCreate, {
    messageId: id, type: COMMANDS.tenderCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function publishTender(ctx: RequestContext, tenderId: string): Promise<Accepted> {
  // GAP-PROCUREMENT-TENDERS-DETAIL-05: a tender is published as its NIT - without
  // a current NIT document there is nothing to publish. The detail page disables
  // the button with the same rule; this is the real control (HTTP entry point;
  // the consumer stays unchanged so already-queued publishes are not stranded).
  const tender = await repo.findTenderById(tenderId);
  if (!tender || tender.tenantId !== ctx.tenantId) {
    throw new HttpError(404, "NOT_FOUND", "tender not found");
  }
  const docs = await docsRepo.listDocsByTender(tenderId, ctx.tenantId);
  if (!docs.some((d) => d.docType === "nit" && d.isCurrent)) {
    throw new HttpError(409, "NIT_REQUIRED", "attach the NIT document before publishing this tender");
  }
  await queue.publish(COMMANDS.tenderPublish, {
    messageId: randomUUID(), type: COMMANDS.tenderPublish,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id: tenderId, tenantId: ctx.tenantId },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "tender", tenderId));
  return { id: tenderId, status: "accepted", correlationId: ctx.correlationId };
}

export async function submitBid(ctx: RequestContext, tenderId: string, body: SubmitBidBody): Promise<Accepted> {
  // G-ASYNC-1: defense-in-depth synchronous pre-check mirroring the
  // consumer's own BIDDING_CLOSED / DUPLICATE_BID rejections
  // (tender/consumer.ts's tenderBidSubmit handler) and this file's own C1
  // pattern on awardTender() below. Rejects the common case with a proper
  // 4xx instead of only asynchronously. This does NOT replace the consumer's
  // check: a tender can still close, or a duplicate bid still land, in the
  // window between this read and the consumer processing the command later
  // — that residual race is exactly what `id` (the commandId) plus
  // `GET /v1/procurement/tenders/commands/:id/status` (routes.ts) is for.
  // This check only reduces how often a caller needs to fall back to it.
  const tender = await repo.findTenderById(tenderId);
  if (!tender || tender.tenantId !== ctx.tenantId) {
    throw new HttpError(404, "NOT_FOUND", "tender not found");
  }
  if (tender.status !== "published") {
    throw new HttpError(409, "BIDDING_CLOSED", `bids accepted only while tender is 'published' (is '${tender.status}')`);
  }
  if (tender.bidClosingDate) {
    const closeMs = Date.parse(`${tender.bidClosingDate}T23:59:59.999Z`);
    if (Number.isFinite(closeMs) && Date.now() > closeMs) {
      throw new HttpError(409, "BIDDING_CLOSED", `bid closing date ${tender.bidClosingDate} has passed`);
    }
  }
  const existingBids = await repo.findBidsByTender(tenderId);
  if (existingBids.some((b) => b.vendorId === body.vendorId)) {
    throw new HttpError(409, "DUPLICATE_BID", `vendor ${body.vendorId} has already submitted a bid for this tender`);
  }

  // PRO-D1: a blacklisted / debarred vendor is refused at bid ENTRY, synchronously
  // (422), instead of being accepted and only blocked at award. The consumer and
  // the award path re-check (defence in depth).
  if (await db.transaction((tx) => blacklistRepo.isVendorBarredTx(tx, ctx.tenantId, body.vendorId))) {
    throw new HttpError(422, "VENDOR_BLACKLISTED", `vendor ${body.vendorId} is blacklisted/debarred and cannot submit a bid`);
  }

  const id = randomUUID();
  await queue.publish(COMMANDS.tenderBidSubmit, {
    messageId: id, type: COMMANDS.tenderBidSubmit,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenderId, tenantId: ctx.tenantId, ...body },
  });
  // `id` is the commandId to poll — it is the same value forwarded as the
  // queue message's messageId above, which relayOnce()/recordCommandOutcome
  // key on end-to-end (see @civitasone/outbox's commandResults doc comment).
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function technicalEvaluate(ctx: RequestContext, tenderId: string, body: TechEvaluateBody): Promise<Accepted> {
  // PRO-D1: a blacklisted/debarred vendor's bid cannot be qualified (sync 422).
  const qualifyIds = new Set(body.results.filter((r) => r.qualified).map((r) => r.bidId));
  if (qualifyIds.size > 0) {
    const bids = (await repo.findBidsByTender(tenderId)).filter((b) => qualifyIds.has(b.id));
    for (const b of bids) {
      if (await db.transaction((tx) => blacklistRepo.isVendorBarredTx(tx, ctx.tenantId, b.vendorId))) {
        throw new HttpError(422, "VENDOR_BLACKLISTED", `bid ${b.id}: vendor is blacklisted/debarred and cannot be technically qualified`);
      }
    }
  }
  await queue.publish(COMMANDS.tenderTechEvaluate, {
    messageId: randomUUID(), type: COMMANDS.tenderTechEvaluate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id: tenderId, tenantId: ctx.tenantId, results: body.results },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "tender", tenderId));
  return { id: tenderId, status: "accepted", correlationId: ctx.correlationId };
}

/** Open ALL financial envelopes for technically-qualified bids of a tender. */
export async function openFinancials(ctx: RequestContext, tenderId: string): Promise<Accepted> {
  await queue.publish(COMMANDS.tenderFinancialOpen, {
    messageId: randomUUID(), type: COMMANDS.tenderFinancialOpen,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id: tenderId, tenantId: ctx.tenantId },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "tender", tenderId));
  return { id: tenderId, status: "accepted", correlationId: ctx.correlationId };
}

/** Determine L1 and award → emit PO creation. */
export async function awardTender(ctx: RequestContext, tenderId: string, body: AwardTenderBody = {}): Promise<Accepted> {
  // C1: Segregation of duties — reject self-award synchronously with 403 before
  // enqueuing. The award approver must differ from the tender creator and the
  // technical evaluator. (The award consumer re-checks in-txn as defense-in-depth.)
  const tender = await repo.findTenderById(tenderId);
  if (!tender || tender.tenantId !== ctx.tenantId) {
    throw new HttpError(404, "NOT_FOUND", "tender not found");
  }
  try {
    assertDistinctMakerChecker(tender.createdBy, ctx.actorId);
    if (tender.techEvaluatedBy) assertTechEvaluatorDistinct(tender.techEvaluatedBy, ctx.actorId);
  } catch (err) {
    if (err instanceof DomainError) throw new HttpError(403, err.code, err.message);
    throw err;
  }

  await queue.publish(COMMANDS.tenderAward, {
    messageId: randomUUID(), type: COMMANDS.tenderAward,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id: tenderId, tenantId: ctx.tenantId, ...(body.sanctionRef ? { sanctionRef: body.sanctionRef } : {}) },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "tender", tenderId));
  return { id: tenderId, status: "accepted", correlationId: ctx.correlationId };
}
