/**
 * DEF-08: separation of duties across the money lifecycle.
 *
 *   create -> approve (maker/checker/authorizer) -> disburse (initiate/complete/fail)
 *          -> reconcile -> [reverse]
 *
 * Each later stage must be performed by a DIFFERENT person from the stages before it:
 *
 *   disburse  : not the request creator, not anyone who approved it
 *   reconcile : + not whoever initiated or completed the disbursement
 *   reverse   : + not whoever reconciled it
 *
 * The check runs twice: synchronously in the route (clean 409 for the caller) and again
 * inside the consumer's transaction, which is the authoritative one (a command can be
 * published by anything that can reach the queue, and state can move between the two).
 */
import type { ScopedTx } from "../../shared/db.js";
import { scopedRead } from "../../shared/db.js";
import type { RefundRequestRow } from "../requests/schema.js";
import type { DisbursementRow } from "./schema.js";
import * as approvalRepo from "../processing/repo.js";

export type Stage = "disburse" | "reconcile" | "reverse";

export interface StageActors {
  creator: string;
  approvers: ReadonlySet<string>;
  initiator?: string | null | undefined;
  completer?: string | null | undefined;
  reconciler?: string | null | undefined;
}

export function sodViolation(stage: Stage, actorId: string, a: StageActors): string | null {
  if (actorId === a.creator) return "the officer who created the refund request";
  if (a.approvers.has(actorId)) return "an officer who approved the refund request";
  if (stage === "disburse") return null;
  if (actorId === a.initiator) return "the officer who initiated the disbursement";
  if (actorId === a.completer) return "the officer who completed the disbursement";
  if (stage === "reconcile") return null;
  if (actorId === a.reconciler) return "the officer who reconciled the disbursement";
  return null;
}

export function actorsFor(request: RefundRequestRow, approvers: string[], disb?: DisbursementRow | null): StageActors {
  return {
    creator: request.createdBy,
    approvers: new Set(approvers),
    initiator: disb?.createdBy,
    completer: disb?.completedBy,
    reconciler: disb?.reconciledBy,
  };
}

export async function loadActors(request: RefundRequestRow, disb?: DisbursementRow | null): Promise<StageActors> {
  const approvers = await scopedRead((tx) => approvalRepo.approverIdsTx(tx, request.id, request.tenantId));
  return actorsFor(request, approvers, disb);
}

export async function loadActorsTx(tx: ScopedTx, request: RefundRequestRow, disb?: DisbursementRow | null): Promise<StageActors> {
  return actorsFor(request, await approvalRepo.approverIdsTx(tx, request.id, request.tenantId), disb);
}
