import type { Queue } from "@civitasone/queue";
import { registerCommand } from "../../shared/handler.js";
import { transition } from "../../shared/rows.js";
import { COMMANDS } from "../../topics.js";
import { assignments, type AssignmentRow } from "../movement/schema.js";
import { assignmentIdPayload, overridePayload } from "./validators.js";

/**
 * Assignment states: proposed -> accepted -> locked. An override re-points a proposed/accepted assignment at another
 * post with a reason code and leaves it accepted (flagged `overridden`). Dual-approval of overrides is D-ST-18
 * (PROPOSED) and is NOT built. Order generation accepts accepted|locked assignments only.
 */
export function registerAssignmentConsumers(queue: Queue): void {
  registerCommand(queue, COMMANDS.acceptAssignment, {
    schema: assignmentIdPayload,
    resourceType: "assignment",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      await transition<AssignmentRow>(h.tx, assignments, p.id, h.tenantId, h.actorId, ["proposed"], { status: "accepted" });
      await h.audit({ action: "assignment.accept", resourceType: "assignment", resourceId: p.id });
    },
  });

  registerCommand(queue, COMMANDS.overrideAssignment, {
    schema: overridePayload,
    resourceType: "assignment",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      const row = await transition<AssignmentRow>(h.tx, assignments, p.id, h.tenantId, h.actorId, ["proposed", "accepted"], {
        status: "accepted",
        postId: p.postId,
        overridden: true,
        overrideReason: p.reasonCode,
        source: "override",
      });
      await h.audit({
        action: "assignment.override",
        resourceType: "assignment",
        resourceId: p.id,
        details: { postId: row.postId, reasonCode: p.reasonCode },
      });
    },
  });

  registerCommand(queue, COMMANDS.lockAssignment, {
    schema: assignmentIdPayload,
    resourceType: "assignment",
    resourceId: (p) => p.id,
    handle: async (h, p) => {
      await transition<AssignmentRow>(h.tx, assignments, p.id, h.tenantId, h.actorId, ["accepted"], { status: "locked" });
      await h.audit({ action: "assignment.lock", resourceType: "assignment", resourceId: p.id });
    },
  });
}
