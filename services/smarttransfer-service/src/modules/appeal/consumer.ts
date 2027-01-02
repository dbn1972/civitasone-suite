import { and, eq } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { registerCommand, refuse } from "../../shared/handler.js";
import { mustGet, transition } from "../../shared/rows.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { appeals, assignments, orders, requests, type AppealRow, type AssignmentRow, type OrderRow, type RequestRow } from "../movement/schema.js";
import { submitAppealPayload, decideAppealPayload } from "./validators.js";
import { appealSodViolation, withinAppealWindow } from "./domain.js";
import { cancelOrderRow, draftOrderFor } from "../order/consumer.js";

const APPEALABLE = ["issued", "relieved", "closed"] as const;

export function registerAppealConsumers(queue: Queue): void {
  registerCommand(queue, COMMANDS.submitAppeal, {
    schema: submitAppealPayload,
    resourceType: "appeal",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const o = await mustGet<OrderRow>(h.tx, orders, p.orderId, h.tenantId, "ORDER_NOT_FOUND");
      if (!(APPEALABLE as readonly string[]).includes(o.status)) throw refuse("ORDER_NOT_APPEALABLE", { orderId: o.id, status: o.status });
      if (!withinAppealWindow(o.issuedAt, new Date())) throw refuse("APPEAL_WINDOW_EXPIRED", { orderId: o.id });
      const open = await h.tx
        .select({ id: appeals.id })
        .from(appeals)
        .where(and(eq(appeals.orderId, o.id), eq(appeals.status, "submitted")))
        .limit(1);
      if (open.length > 0) throw refuse("APPEAL_ALREADY_OPEN", { orderId: o.id });
      await h.tx.insert(appeals).values({
        id: p.id,
        tenantId: h.tenantId,
        jurisdictionUnitId: o.jurisdictionUnitId,
        status: "submitted",
        orderId: o.id,
        employeeId: o.employeeId,
        groundCode: p.groundCode,
        statement: p.statement,
        createdBy: h.actorId,
        updatedBy: h.actorId,
      });
      await h.emit(EVENTS.appealSubmitted, { appealId: p.id, orderId: o.id, employeeId: o.employeeId, groundCode: p.groundCode });
      await h.audit({ action: "appeal.submit", resourceType: "appeal", resourceId: p.id, details: { orderId: o.id, groundCode: p.groundCode } });
    },
  });

  // submitted -> decided. The route already checked the APPEAL-AUTHORITY role; SoD (decider != maker/approver/appellant)
  // is enforced here. A `modified` outcome supersedes the original order and drafts a re-order (new assignment, new
  // order number, maker = the appeal authority) that must be approved and published like any other order.
  registerCommand(queue, COMMANDS.decideAppeal, {
    schema: decideAppealPayload,
    resourceType: "appeal",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const ap = await mustGet<AppealRow>(h.tx, appeals, p.id, h.tenantId, "APPEAL_NOT_FOUND");
      if (ap.status !== "submitted") throw refuse("INVALID_STATE", { id: p.id, expected: ["submitted"] });
      const o = await mustGet<OrderRow>(h.tx, orders, ap.orderId, h.tenantId, "ORDER_NOT_FOUND");
      const v = appealSodViolation(h.actorId, o);
      if (v) throw refuse("SOD_VIOLATION", { appealId: p.id, conflictsWith: v });

      let resultingOrderId: string | null = null;
      if (p.outcome === "modified") {
        if (!p.modifiedPostId || !p.effectiveDate) throw refuse("MODIFICATION_REQUIRED", { appealId: p.id });
        if (!o.requestId) throw refuse("REQUEST_REQUIRED", { orderId: o.id });
        const old = await mustGet<AssignmentRow>(h.tx, assignments, o.assignmentId, h.tenantId, "ASSIGNMENT_NOT_FOUND");
        const req = await mustGet<RequestRow>(h.tx, requests, o.requestId, h.tenantId, "REQUEST_NOT_FOUND");
        await cancelOrderRow(h, o.id, "APPEAL_MODIFIED", "superseded", APPEALABLE);
        const [na] = await h.tx
          .insert(assignments)
          .values({
            tenantId: h.tenantId,
            jurisdictionUnitId: old.jurisdictionUnitId,
            status: "accepted",
            runId: old.runId,
            employeeId: old.employeeId,
            postId: p.modifiedPostId,
            requestId: old.requestId,
            rank: null,
            source: "appeal",
            overridden: true,
            overrideReason: "APPEAL_MODIFIED",
            createdBy: h.actorId,
            updatedBy: h.actorId,
          })
          .returning();
        await draftOrderFor(h, p.reorderId, na as AssignmentRow, req, p.effectiveDate, {
          supersedesOrderId: o.id,
          reasonCode: "APPEAL_MODIFIED",
        });
        resultingOrderId = p.reorderId;
      }
      await transition<AppealRow>(h.tx, appeals, p.id, h.tenantId, h.actorId, ["submitted"], {
        status: "decided",
        outcome: p.outcome,
        reasonCode: p.reasonCode,
        decidedBy: h.actorId,
        decidedAt: new Date(),
        ...(p.modifiedPostId ? { modifiedPostId: p.modifiedPostId } : {}),
        ...(resultingOrderId ? { resultingOrderId } : {}),
      });
      await h.emit(EVENTS.appealDecided, { appealId: p.id, orderId: o.id, outcome: p.outcome, decidedBy: h.actorId, reasonCode: p.reasonCode });
      await h.audit({
        action: "appeal.decide",
        resourceType: "appeal",
        resourceId: p.id,
        details: { orderId: o.id, outcome: p.outcome, ...(resultingOrderId ? { resultingOrderId } : {}) },
      });
    },
  });
}
