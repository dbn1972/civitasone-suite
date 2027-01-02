import { and, eq, ne } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { registerCommand, refuse } from "../../shared/handler.js";
import { mustGet, transition } from "../../shared/rows.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { cycles, requests, type CycleRow, type RequestRow, type RequestDetails } from "../movement/schema.js";
import { createRequestPayload, requestIdPayload } from "./validators.js";
import { evaluateEligibility, requiredAuthority, type MovementKind } from "./domain.js";

const hist = (status: string, by: string) => ({ status, at: new Date().toISOString(), by });

export function registerRequestConsumers(queue: Queue): void {
  // draft — the request is raised in an OPEN cycle. One live request per employee per cycle (partial unique index).
  registerCommand(queue, COMMANDS.createRequest, {
    schema: createRequestPayload,
    resourceType: "request",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const cycle = await mustGet<CycleRow>(h.tx, cycles, p.cycleId, h.tenantId, "CYCLE_NOT_FOUND");
      if (cycle.status !== "open") throw refuse("CYCLE_NOT_OPEN", { cycleId: p.cycleId });
      const dup = await h.tx
        .select({ id: requests.id })
        .from(requests)
        .where(and(eq(requests.cycleId, p.cycleId), eq(requests.employeeId, p.employeeId), ne(requests.status, "withdrawn")))
        .limit(1);
      if (dup.length > 0) throw refuse("REQUEST_ALREADY_EXISTS", { employeeId: p.employeeId });
      const details: RequestDetails = {
        profile: p.profile,
        target: p.target,
        ...(p.terms ? { terms: p.terms } : {}),
        history: [hist("draft", h.actorId)],
      };
      await h.tx.insert(requests).values({
        id: p.id,
        tenantId: h.tenantId,
        jurisdictionUnitId: cycle.jurisdictionUnitId,
        status: "draft",
        cycleId: p.cycleId,
        employeeId: p.employeeId,
        movementTypeId: cycle.movementTypeId,
        movementKind: p.movementKind,
        initiation: p.initiation,
        reasonCode: p.reasonCode,
        requiredAuthority: requiredAuthority(p.movementKind),
        details,
        createdBy: h.actorId,
        updatedBy: h.actorId,
      });
      await h.audit({
        action: "request.create",
        resourceType: "request",
        resourceId: p.id,
        details: { movementKind: p.movementKind, initiation: p.initiation },
      });
    },
  });

  // draft -> submitted
  registerCommand(queue, COMMANDS.submitRequest, {
    schema: requestIdPayload,
    resourceType: "request",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const cur = await mustGet<RequestRow>(h.tx, requests, p.id, h.tenantId, "REQUEST_NOT_FOUND");
      const row = await transition<RequestRow>(h.tx, requests, p.id, h.tenantId, h.actorId, ["draft"], {
        status: "submitted",
        details: { ...cur.details, history: [...cur.details.history, hist("submitted", h.actorId)] },
      });
      await h.emit(EVENTS.requestSubmitted, {
        requestId: row.id,
        cycleId: row.cycleId,
        employeeId: row.employeeId,
        movementTypeId: row.movementTypeId ?? row.cycleId,
      });
      await h.audit({ action: "request.submit", resourceType: "request", resourceId: p.id });
    },
  });

  // submitted -> validated -> eligible | ineligible (one deterministic step; both states recorded in history).
  // asOf is the cycle's freeze instant (fallback: open instant), NOT the wall clock, so the verdict is replayable.
  registerCommand(queue, COMMANDS.validateRequest, {
    schema: requestIdPayload,
    resourceType: "request",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const cur = await mustGet<RequestRow>(h.tx, requests, p.id, h.tenantId, "REQUEST_NOT_FOUND");
      if (cur.status !== "submitted") throw refuse("INVALID_STATE", { id: p.id, expected: ["submitted"] });
      const cycle = await mustGet<CycleRow>(h.tx, cycles, cur.cycleId, h.tenantId, "CYCLE_NOT_FOUND");
      const asOf = new Date(cycle.calendar?.freezesAt ?? cycle.calendar?.opensAt ?? new Date().toISOString());
      const verdict = evaluateEligibility(cur.movementKind as MovementKind, cur.details, asOf);
      const final = verdict.eligible ? "eligible" : "ineligible";
      await transition<RequestRow>(h.tx, requests, p.id, h.tenantId, h.actorId, ["submitted"], {
        status: final,
        eligibility: verdict,
        details: {
          ...cur.details,
          history: [...cur.details.history, hist("validated", h.actorId), hist(final, h.actorId)],
        },
      });
      await h.audit({
        action: "request.validate",
        resourceType: "request",
        resourceId: p.id,
        details: { verdict: final, reasons: verdict.reasons, rulesVersion: verdict.rulesVersion },
      });
    },
  });
}
