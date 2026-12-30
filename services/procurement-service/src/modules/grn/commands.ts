import { randomUUID } from "node:crypto";
import { idempotentId } from "@civitasone/auth";
import type { RequestContext } from "@civitasone/types";
import { queue, cache } from "../../shared/infra.js";
import { db } from "../../shared/db.js";
import { COMMANDS } from "../../topics.js";
import { HttpError } from "../../shared/context.js";
import { precheckGrnStock } from "../../shared/inventory-client.js";
import * as repo from "./repo.js";
import * as poRepo from "../po/repo.js";
import { isPoReceivable, canAmendGrn, canInspectGrn, assertDistinctReceiverInspector, assertWithinOpenQty, DomainError, needsReceivingStore, normalizePoItemRef } from "./domain.js";
import type { CreateGrnBody, AmendGrnBody, AcceptGrnBody } from "./validators.js";

export type Accepted = { id: string; status: string; correlationId: string };

// RFC-4122 shape check — a poRef must resolve to a UUID PO id; anything else
// cannot be a real PO and is rejected as not-found before touching the DB.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createGrn(ctx: RequestContext, input: CreateGrnBody): Promise<Accepted> {
  // GAP-PROCUREMENT-GRN-NEW-04 — reject a GRN whose vendor does not match the
  // referenced PO's vendor BEFORE queueing, so the caller gets an immediate
  // 4xx (a GRN against the wrong vendor would corrupt the three-way match).
  // The PO must also exist and belong to this tenant.
  const poId = input.poRef.replace(/^procurement_po:/, "");
  // A poRef that is not a well-formed UUID can never match a PO id (the id
  // column is UUID-typed, so querying it with a free-form string would raise a
  // Postgres "invalid input syntax for type uuid" error and surface as a 500).
  // Treat it as a not-found reference and fail closed with a clean 404.
  if (!UUID_RE.test(poId)) {
    throw new HttpError(404, "PO_NOT_FOUND", "referenced purchase order not found");
  }
  const po = await poRepo.findPoById(poId, ctx.tenantId);
  if (!po || po.tenantId !== ctx.tenantId) {
    throw new HttpError(404, "PO_NOT_FOUND", "referenced purchase order not found");
  }
  // A GRN may only be raised against a PO that has cleared approval; receiving
  // against a draft/pending/rejected/cancelled/closed PO would let a three-way
  // match complete on a never-approved order.
  if (!isPoReceivable(po.status)) {
    throw new HttpError(409, "PO_NOT_APPROVED", `goods cannot be received against a purchase order in status '${po.status}'; it must be approved first`);
  }
  if (po.vendorId && input.vendorId && po.vendorId !== input.vendorId) {
    throw new HttpError(422, "VENDOR_PO_MISMATCH", "GRN vendor does not match the purchase order's vendor");
  }
  // GAP-PROCUREMENT-GRN-NEW-06 - synchronous over-receipt check so the caller
  // gets an immediate 422 (the consumer re-checks under a per-PO lock).
  const poItems = await poRepo.findPoItemsByPoId(poId, ctx.tenantId);
  // F131: every line ref is carried forward as the PO item's own id.
  const body: CreateGrnBody = { ...input, items: input.items.map((i) => ({ ...i, poItemRef: normalizePoItemRef(i.poItemRef, poId, poItems) })) };
  const orderedByRef = new Map(poItems.map((pi) => [pi.id, pi.quantity]));
  // UAT T-EDGE TE-04: a line that is not on the PO used to be 202-accepted and then
  // dead-lettered by the worker (assertPoItemsResolved). Refused here instead.
  const unknownLine = body.items.findIndex((i) => !orderedByRef.has(i.poItemRef));
  if (unknownLine >= 0) {
    throw new HttpError(422, "PO_LINE_NOT_FOUND", "a GRN line does not match any line of the purchase order", [
      { field: `items.${unknownLine}.poItemRef`, message: "Choose a line of this purchase order.", code: "PO_LINE_NOT_FOUND" },
    ]);
  }
  const committed = await db.transaction((tx) => repo.committedQtyByPoItemTx(tx, ctx.tenantId, poId));
  try {
    assertWithinOpenQty(
      body.items.flatMap((i) => (orderedByRef.has(i.poItemRef)
        ? [{ poItemRef: i.poItemRef, orderedQty: orderedByRef.get(i.poItemRef)!, receivedQty: i.receivedQty }]
        : [])),
      committed,
    );
  } catch (err) {
    if (err instanceof DomainError) throw new HttpError(422, err.code, err.message);
    throw err;
  }
  // UAT T-EDGE TE-09: id (and messageId) from the X-Idempotency-Key when sent (meeting pattern).
  const id = ctx.idempotencyKey ? idempotentId(ctx) : randomUUID();
  await queue.publish(COMMANDS.grnCreate, {
    messageId: id, type: COMMANDS.grnCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * DOM-002 — separation of duties, checked synchronously at the route
 * boundary before anything is queued (mirrors po/amendment-commands.ts's
 * approveAmendment / assertDistinctMakerChecker pattern). The inspector is
 * `ctx.actorId` of THIS call — the accept/reject caller's own authenticated
 * identity — never a client-supplied field, and must differ from
 * `grn.createdBy` (the actor who made the earlier, independent CREATE call).
 * A same-actor attempt is rejected with 403 before it ever reaches the
 * queue. The consumer (see grn/consumer.ts) re-checks both the status and
 * the SoD rule again under the DB transaction lock for defense-in-depth,
 * since this route-level check and the consumer's write are not atomic.
 */
async function guardInspectable(ctx: RequestContext, id: string): Promise<void> {
  const grn = await repo.findGrnById(id);
  if (!grn || grn.tenantId !== ctx.tenantId) throw new HttpError(404, "NOT_FOUND", "GRN not found");
  try {
    if (!canInspectGrn(grn)) {
      throw new DomainError("GRN_NOT_INSPECTABLE", `GRN in status '${grn.status}' cannot be inspected`);
    }
    assertDistinctReceiverInspector(grn.createdBy, ctx.actorId);
  } catch (err) {
    if (err instanceof DomainError) {
      throw new HttpError(err.code === "SOD_VIOLATION" ? 403 : 409, err.code, err.message);
    }
    throw err;
  }
}

/**
 * DOM-002 — wires the real inspection "pass" path. `remarks` is the only
 * client-supplied field; the inspector identity is ctx.actorId, established
 * by this call's own auth, not by anything in the request body.
 */
export async function acceptGrn(ctx: RequestContext, id: string, body: AcceptGrnBody): Promise<Accepted> {
  await guardInspectable(ctx, id);
  // UAT b10 F95: refuse synchronously (422) an accept that inventory could never post as a stock receipt, instead of
  // a 202 that later dead-letters on GRN_NO_RECEIVING_STORE. The store comes from the GRN or from this accept call.
  const grn = await repo.findGrnById(id);
  if (grn) {
    const items = await repo.findGrnItemsByGrnId(id);
    const poItems = await poRepo.findPoItemsByPoId(grn.poRef.replace(/^procurement_po:/, ""), ctx.tenantId);
    const typeByRef = new Map(poItems.map((pi) => [pi.id, pi.itemType]));
    const lines = items.map((i) => ({ itemCode: i.itemCode, acceptedQty: i.acceptedQty, poItemType: typeByRef.get(i.poItemRef) }));
    const storeId = body.storeId ?? grn.storeId ?? undefined;
    if (!storeId && needsReceivingStore(lines)) {
      throw new HttpError(422, "GRN_NO_RECEIVING_STORE",
        "This GRN accepts stock items but names no receiving store. Choose the inventory store the goods go into.");
    }
    // UAT B23: inventory dead-letters (UNKNOWN_ITEM_CODE / AMBIGUOUS_ITEM_CODE / UNKNOWN_STORE) a GRN whose stock
    // lines are not exactly one active item of the tenant, or whose store is not an active store. Ask it now.
    const stockSkus = [...new Set(lines.filter((l) => needsReceivingStore([l])).map((l) => l.itemCode))];
    if (stockSkus.length > 0) {
      const check = await precheckGrnStock(ctx.tenantId, stockSkus, storeId);
      if (check) {
        if (check.unknownSkus.length > 0) {
          const idx = items.findIndex((i) => check.unknownSkus.includes(i.itemCode));
          throw new HttpError(422, "UNKNOWN_ITEM_CODE",
            `Item code ${check.unknownSkus.join(", ")} is not an active inventory item. Create it in the item master (with this SKU) before accepting the GRN.`,
            [{ field: `items.${idx}.itemCode`, message: `No active inventory item has SKU ${check.unknownSkus[0]}.`, code: "UNKNOWN_ITEM_CODE" }]);
        }
        if (check.ambiguousSkus.length > 0) {
          throw new HttpError(422, "AMBIGUOUS_ITEM_CODE",
            `More than one active inventory item has SKU ${check.ambiguousSkus.join(", ")}. Make the SKU unique in the item master first.`);
        }
        if (check.storeKnown === false) {
          throw new HttpError(422, "UNKNOWN_STORE", "The chosen receiving store is not an active store of this tenant.",
            [{ field: "storeId", message: "Choose an active inventory store.", code: "UNKNOWN_STORE" }]);
        }
      }
    }
  }
  const msgId = randomUUID();
  await queue.publish(COMMANDS.grnAccept, {
    messageId: msgId, type: COMMANDS.grnAccept,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, remarks: body.remarks, ...(body.storeId ? { storeId: body.storeId } : {}) },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "grn", id));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * DOM-002 — wires the real inspection "fail" path. Same identity rule as
 * acceptGrn: the inspector is ctx.actorId, `reason` is the only
 * client-supplied field.
 */
export async function rejectGrn(ctx: RequestContext, id: string, reason: string): Promise<Accepted> {
  await guardInspectable(ctx, id);
  const msgId = randomUUID();
  await queue.publish(COMMANDS.grnReject, {
    messageId: msgId, type: COMMANDS.grnReject,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, reason },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "grn", id));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * Req 1.2 — GRN partial-delivery amendment. The amendability guard runs
 * synchronously at the route boundary (not inside the consumer) so the
 * caller gets an immediate 409 GRN_NOT_AMENDABLE instead of a queued command
 * that silently no-ops. Mirrors the PO amendment route guard pattern.
 */
export async function amendGrn(ctx: RequestContext, id: string, body: AmendGrnBody): Promise<Accepted> {
  const grn = await repo.findGrnById(id);
  if (!grn || grn.tenantId !== ctx.tenantId) throw new HttpError(404, "NOT_FOUND", "GRN not found");
  if (!canAmendGrn(grn)) {
    throw new HttpError(409, "GRN_NOT_AMENDABLE", `GRN in status '${grn.status}' cannot be amended`);
  }
  const msgId = randomUUID();
  await queue.publish(COMMANDS.grnAmend, {
    messageId: msgId, type: COMMANDS.grnAmend,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, lines: body.lines },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "grn", id));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}
