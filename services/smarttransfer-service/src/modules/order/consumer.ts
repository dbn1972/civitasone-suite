import { and, eq, inArray } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { registerCommand, refuse, type HandlerCtx } from "../../shared/handler.js";
import { mustGet, transition } from "../../shared/rows.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { assignments, orders, requests, relievingRecords, joiningRecords, type AssignmentRow, type OrderRow, type RequestRow } from "../movement/schema.js";
import { generateOrderPayload, orderIdPayload, reasonPayload } from "./validators.js";
import { financialYear, formatOrderNumber, sequenceScope, sodViolation, SIGNING_STATE } from "./domain.js";
import { nextSequence } from "./repo.js";
import type { MovementKind } from "../request/domain.js";

/** Shared by generate (step 5) and the appeal re-order: draft an order for an accepted assignment. */
export async function draftOrderFor(
  h: HandlerCtx,
  orderId: string,
  assignment: AssignmentRow,
  request: RequestRow,
  effectiveDate: string,
  extra: { supersedesOrderId?: string; reasonCode?: string } = {},
): Promise<OrderRow> {
  const kind = request.movementKind as MovementKind;
  const seq = await nextSequence(h.tx, h.tenantId, sequenceScope(kind, financialYear(effectiveDate)));
  const orderNumber = formatOrderNumber(sequenceScope(kind, financialYear(effectiveDate)), seq);
  const d = request.details;
  const terms: Record<string, unknown> =
    kind === "deputation"
      ? { org: d.target.org, periodMonths: d.terms?.periodMonths, lienRetained: d.terms?.lienRetained, foreignServiceTermsRef: d.terms?.foreignServiceTermsRef }
      : kind === "inter_cadre"
        ? { fromCadre: d.profile.cadre, toCadre: d.target.cadre, cadreChangeConsent: d.terms?.cadreChangeConsent }
        : { fromDistrict: d.profile.district, toDistrict: d.target.district };
  const [row] = await h.tx
    .insert(orders)
    .values({
      id: orderId,
      tenantId: h.tenantId,
      jurisdictionUnitId: assignment.jurisdictionUnitId,
      status: "drafted",
      assignmentId: assignment.id,
      employeeId: assignment.employeeId,
      orderNumber,
      requestId: request.id,
      postId: assignment.postId,
      movementKind: kind,
      requiredAuthority: request.requiredAuthority,
      effectiveDate,
      makerId: h.actorId,
      terms,
      ...(extra.supersedesOrderId ? { supersedesOrderId: extra.supersedesOrderId } : {}),
      ...(extra.reasonCode ? { reasonCode: extra.reasonCode } : {}),
      createdBy: h.actorId,
      updatedBy: h.actorId,
    })
    .returning();
  await h.emit(EVENTS.orderDrafted, { orderId, assignmentId: assignment.id, orderNumber });
  await h.audit({
    action: "order.generate",
    resourceType: "order",
    resourceId: orderId,
    details: { orderNumber, movementKind: kind, requiredAuthority: request.requiredAuthority },
  });
  return row as OrderRow;
}

async function enforceSoD(h: HandlerCtx, order: OrderRow): Promise<void> {
  let requesterId: string | null = null;
  if (order.requestId) {
    const r = await mustGet<RequestRow>(h.tx, requests, order.requestId, h.tenantId, "REQUEST_NOT_FOUND");
    requesterId = r.createdBy;
  }
  const v = sodViolation(h.actorId, order, requesterId);
  if (v) throw refuse("SOD_VIOLATION", { orderId: order.id, conflictsWith: v });
}

export function registerOrderConsumers(queue: Queue): void {
  registerCommand(queue, COMMANDS.generateOrder, {
    schema: generateOrderPayload,
    resourceType: "order",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const a = await mustGet<AssignmentRow>(h.tx, assignments, p.assignmentId, h.tenantId, "ASSIGNMENT_NOT_FOUND");
      if (a.status !== "accepted" && a.status !== "locked") throw refuse("ASSIGNMENT_NOT_ACCEPTED", { assignmentId: a.id, status: a.status });
      if (!a.requestId) throw refuse("REQUEST_REQUIRED", { assignmentId: a.id });
      const r = await mustGet<RequestRow>(h.tx, requests, a.requestId, h.tenantId, "REQUEST_NOT_FOUND");
      await draftOrderFor(h, p.id, a, r, p.effectiveDate);
    },
  });

  // drafted -> approved by the COMPETENT AUTHORITY (route checks the level role) with maker-checker enforced here.
  registerCommand(queue, COMMANDS.approveOrder, {
    schema: orderIdPayload,
    resourceType: "order",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const o = await mustGet<OrderRow>(h.tx, orders, p.id, h.tenantId, "ORDER_NOT_FOUND");
      await enforceSoD(h, o);
      await transition<OrderRow>(h.tx, orders, p.id, h.tenantId, h.actorId, ["drafted"], {
        status: "approved",
        approvedBy: h.actorId,
        approvedAt: new Date(),
      });
      await h.audit({
        action: "order.approve",
        resourceType: "order",
        resourceId: p.id,
        details: { makerId: o.makerId, approverId: h.actorId, requiredAuthority: o.requiredAuthority },
      });
    },
  });

  registerCommand(queue, COMMANDS.rejectOrder, {
    schema: reasonPayload,
    resourceType: "order",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const o = await mustGet<OrderRow>(h.tx, orders, p.id, h.tenantId, "ORDER_NOT_FOUND");
      await enforceSoD(h, o);
      await transition<OrderRow>(h.tx, orders, p.id, h.tenantId, h.actorId, ["drafted"], { status: "rejected", reasonCode: p.reasonCode });
      await h.audit({ action: "order.reject", resourceType: "order", resourceId: p.id, details: { reasonCode: p.reasonCode } });
    },
  });

  // approved -> issued: the order is published; relieving + joining records are opened (pending).
  registerCommand(queue, COMMANDS.publishOrder, {
    schema: orderIdPayload,
    resourceType: "order",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const o = await transition<OrderRow>(h.tx, orders, p.id, h.tenantId, h.actorId, ["approved"], { status: "issued", issuedAt: new Date() });
      const audit = { tenantId: h.tenantId, jurisdictionUnitId: o.jurisdictionUnitId, status: "pending", orderId: o.id, employeeId: o.employeeId, createdBy: h.actorId, updatedBy: h.actorId };
      await h.tx.insert(relievingRecords).values({ ...audit, data: {} });
      await h.tx.insert(joiningRecords).values({ ...audit, data: {} });
      if (o.requestId) {
        await h.tx
          .update(requests)
          .set({ status: "ordered", updatedAt: new Date(), updatedBy: h.actorId })
          .where(and(eq(requests.id, o.requestId), eq(requests.tenantId, h.tenantId), inArray(requests.status, ["eligible"])));
      }
      await h.emit(EVENTS.orderIssued, {
        orderId: o.id,
        assignmentId: o.assignmentId,
        employeeId: o.employeeId,
        postId: o.postId ?? o.assignmentId,
        orderNumber: o.orderNumber ?? o.id,
        effectiveDate: o.effectiveDate ?? new Date().toISOString().slice(0, 10),
        signingState: SIGNING_STATE,
      });
      await h.audit({ action: "order.publish", resourceType: "order", resourceId: p.id, details: { orderNumber: o.orderNumber } });
    },
  });

  registerCommand(queue, COMMANDS.cancelOrder, {
    schema: reasonPayload,
    resourceType: "order",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      await cancelOrderRow(h, p.id, p.reasonCode, "cancelled");
    },
  });
}

/** Cancel/supersede an order that has not been acted on (no relieving yet, unless superseding after an appeal). */
export async function cancelOrderRow(
  h: HandlerCtx,
  orderId: string,
  reasonCode: string,
  to: "cancelled" | "superseded",
  from: readonly string[] = ["drafted", "approved", "issued"],
): Promise<OrderRow> {
  const o = await transition<OrderRow>(h.tx, orders, orderId, h.tenantId, h.actorId, from, { status: to, reasonCode });
  await h.tx
    .update(relievingRecords)
    .set({ status: "cancelled", updatedAt: new Date(), updatedBy: h.actorId })
    .where(and(eq(relievingRecords.orderId, orderId), eq(relievingRecords.status, "pending")));
  await h.tx
    .update(joiningRecords)
    .set({ status: "cancelled", updatedAt: new Date(), updatedBy: h.actorId })
    .where(and(eq(joiningRecords.orderId, orderId), eq(joiningRecords.status, "pending")));
  await h.emit(EVENTS.orderCancelled, { orderId, reasonCode, cancelledBy: h.actorId });
  await h.audit({ action: `order.${to}`, resourceType: "order", resourceId: orderId, details: { reasonCode } });
  return o;
}
