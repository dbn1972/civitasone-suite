import { and, eq, inArray } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { registerCommand, refuse } from "../../shared/handler.js";
import { mustGet, transition } from "../../shared/rows.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { orders, requests, relievingRecords, joiningRecords, type OrderRow, type JoiningRecordRow } from "../movement/schema.js";
import { recordJoiningPayload } from "./validators.js";
import { addMonthsUtc } from "./domain.js";

export function registerJoiningConsumers(queue: Queue): void {
  // Joining at the NEW post: requires the employee to have been relieved first; joining cannot precede relieving.
  // Closes the movement (order + request). Deputation additionally fixes the repatriation due date.
  registerCommand(queue, COMMANDS.recordJoining, {
    schema: recordJoiningPayload,
    resourceType: "joining",
    resourceId: (p) => p.orderId,
    handle: async (h, p) => {
      const o = await mustGet<OrderRow>(h.tx, orders, p.orderId, h.tenantId, "ORDER_NOT_FOUND");
      if (o.status !== "relieved") throw refuse("NOT_RELIEVED", { orderId: o.id, status: o.status });
      const rel = (await h.tx.select().from(relievingRecords).where(and(eq(relievingRecords.orderId, o.id), eq(relievingRecords.tenantId, h.tenantId))).limit(1))[0];
      if (!rel?.relievedOn || new Date(p.joinedOn) < rel.relievedOn) throw refuse("JOINED_BEFORE_RELIEVED", { orderId: o.id });
      const chargeAssumedOn = p.chargeAssumedOn ?? p.joinedOn;
      if (new Date(chargeAssumedOn) < new Date(p.joinedOn)) throw refuse("CHARGE_BEFORE_JOINING", { orderId: o.id });
      const jr = (await h.tx.select().from(joiningRecords).where(and(eq(joiningRecords.orderId, o.id), eq(joiningRecords.tenantId, h.tenantId))).limit(1))[0];
      if (!jr) throw refuse("JOINING_RECORD_MISSING", { orderId: o.id });
      await transition<JoiningRecordRow>(h.tx, joiningRecords, jr.id, h.tenantId, h.actorId, ["pending"], {
        status: "joined",
        destOfficeId: p.destOfficeId,
        joinedOn: new Date(p.joinedOn),
        data: {
          joiningReportRef: p.joiningReportRef,
          ...(p.reportedOn ? { reportedOn: p.reportedOn } : {}),
          chargeAssumedOn,
        },
      });

      const terms = { ...o.terms };
      if (o.movementKind === "deputation" && typeof terms.periodMonths === "number") {
        terms.repatriationDueOn = addMonthsUtc(p.joinedOn, terms.periodMonths); // repatriation order itself is deferred
      }
      await transition<OrderRow>(h.tx, orders, o.id, h.tenantId, h.actorId, ["relieved"], { status: "closed", terms });
      if (o.requestId) {
        await h.tx
          .update(requests)
          .set({ status: "closed", updatedAt: new Date(), updatedBy: h.actorId })
          .where(and(eq(requests.id, o.requestId), eq(requests.tenantId, h.tenantId), inArray(requests.status, ["ordered", "eligible"])));
      }
      await h.emit(EVENTS.joiningRecorded, {
        orderId: o.id,
        employeeId: o.employeeId,
        destOfficeId: p.destOfficeId,
        joinedOn: p.joinedOn,
      });
      await h.audit({
        action: "joining.record",
        resourceType: "joining",
        resourceId: jr.id,
        details: { orderId: o.id, movementKind: o.movementKind, ...(terms.repatriationDueOn ? { repatriationDueOn: terms.repatriationDueOn } : {}) },
      });
    },
  });
}
