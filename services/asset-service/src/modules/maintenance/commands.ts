import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { HttpError } from "../../shared/context.js";
import { COMMANDS } from "../../topics.js";
import * as repo from "./repo.js";
import type { MaintenancePlanBody, WorkOrderBody, CompleteWorkOrderBody, MeterReadingBody } from "./validators.js";

export type Accepted = { id: string; status: string; correlationId: string };

export async function createMaintenancePlan(ctx: RequestContext, assetId: string, body: MaintenancePlanBody): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.maintenancePlan, {
    messageId: id, type: COMMANDS.maintenancePlan,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, assetId, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function createWorkOrder(ctx: RequestContext, body: WorkOrderBody): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.workOrderCreate, {
    messageId: id, type: COMMANDS.workOrderCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function completeWorkOrder(ctx: RequestContext, workOrderId: string, body: CompleteWorkOrderBody): Promise<Accepted> {
  // Reject an out-of-lifecycle completion BEFORE anything is enqueued, mirroring approveWriteoffRequest
  // in verification/commands.ts. Without this guard a direct API call could re-complete an already
  // completed work order and re-post its GL maintenance journal (double-posting to the ledger). The UI
  // hides the Complete button once a job is done, but that is not an enforcement point.
  const wo = await repo.findWorkOrderById(workOrderId, ctx.tenantId);
  if (!wo) throw new HttpError(404, "NOT_FOUND", "work order not found");
  if (wo.status !== "open") {
    throw new HttpError(409, "CONFLICT", `work order is already ${wo.status}`);
  }
  const id = randomUUID();
  await queue.publish(COMMANDS.workOrderComplete, {
    messageId: id, type: COMMANDS.workOrderComplete,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id: workOrderId, tenantId: ctx.tenantId, ...body },
  });
  return { id: workOrderId, status: "accepted", correlationId: ctx.correlationId };
}

export async function createMeterReading(ctx: RequestContext, assetId: string, body: MeterReadingBody): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.meterReadingRecord, {
    messageId: id, type: COMMANDS.meterReadingRecord,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, assetId, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}
