import { and, eq } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { registerCommand, refuse } from "../../shared/handler.js";
import { mustGet, transition } from "../../shared/rows.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { orders, relievingRecords, type OrderRow, type RelievingRecordRow } from "../movement/schema.js";
import { recordRelievingPayload } from "./validators.js";
import { lpcTrigger } from "./domain.js";

export function registerRelievingConsumers(queue: Queue): void {
  // Relieving at the OLD post: only an ISSUED order can be relieved against; relieving is on/after the effective date.
  registerCommand(queue, COMMANDS.recordRelieving, {
    schema: recordRelievingPayload,
    resourceType: "relieving",
    resourceId: (p) => p.orderId,
    handle: async (h, p) => {
      const o = await mustGet<OrderRow>(h.tx, orders, p.orderId, h.tenantId, "ORDER_NOT_FOUND");
      if (o.status !== "issued") throw refuse("ORDER_NOT_ISSUED", { orderId: o.id, status: o.status });
      if (o.effectiveDate && p.relievedOn.slice(0, 10) < o.effectiveDate) {
        throw refuse("RELIEVED_BEFORE_EFFECTIVE_DATE", { orderId: o.id });
      }
      const rec = await h.tx
        .select()
        .from(relievingRecords)
        .where(and(eq(relievingRecords.orderId, o.id), eq(relievingRecords.tenantId, h.tenantId)))
        .limit(1);
      const pending = rec[0] as RelievingRecordRow | undefined;
      if (!pending) throw refuse("RELIEVING_RECORD_MISSING", { orderId: o.id });
      const lpc = lpcTrigger(p.lpcRequested, new Date());
      await transition<RelievingRecordRow>(h.tx, relievingRecords, pending.id, h.tenantId, h.actorId, ["pending"], {
        status: "relieved",
        sourceOfficeId: p.sourceOfficeId,
        relievedOn: new Date(p.relievedOn),
        data: {
          handover: p.handover,
          ...(p.relievingOrderRef ? { relievingOrderRef: p.relievingOrderRef } : {}),
          lpc,
        },
      });
      await transition<OrderRow>(h.tx, orders, o.id, h.tenantId, h.actorId, ["issued"], { status: "relieved" });
      await h.emit(EVENTS.relievingRecorded, {
        orderId: o.id,
        employeeId: o.employeeId,
        sourceOfficeId: p.sourceOfficeId,
        relievedOn: p.relievedOn,
      });
      await h.audit({ action: "relieving.record", resourceType: "relieving", resourceId: pending.id, details: { orderId: o.id } });
      // Last-pay-certificate trigger: the fact is recorded on the relieving row and audited so accounts/payroll can
      // act on it. No LPC event contract exists yet (payroll LPC consumer is OPEN) — nothing is emitted for it.
      if (lpc.status === "triggered") {
        await h.audit({ action: "lpc.trigger", resourceType: "relieving", resourceId: pending.id, details: { orderId: o.id, employeeId: o.employeeId } });
      }
    },
  });
}
