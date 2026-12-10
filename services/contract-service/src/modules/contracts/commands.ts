import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { HttpError } from "../../shared/context.js";
import * as repo from "./repo.js";
import { resolvePoRef, ProcurementUnavailableError } from "../../shared/procurement-client.js";
import { assertDistinctMakerChecker, assertAmendmentApproverDistinct, assertCanAmend, assertTransitionAllowed, DomainError, FINISHED_CONTRACT_STATUSES, type ContractStatus } from "./domain.js";
import { assertLegalClearedForActivation } from "./legal-gate.js";
import { listApprovalLevels } from "../approvals/repo.js";
import { MAX_APPROVAL_LEVELS, assertActorMeetsLevel, cumulativeAmendmentBasis, type ApprovalLevel } from "../approvals/domain.js";
import type {
  CreateContractBody, AmendContractBody, ApproveContractBody,
  ActivateContractBody, CloseContractBody, TerminateContractBody,
  CompleteMilestoneBody, MarkMilestoneLateBody, AmendmentDecisionBody, RegisterBondBody, TransitionBondBody,
} from "./validators.js";

/** The tenant's approval-level matrix (DEF-36: now enforced, not advisory). */
export async function loadMatrix(tenantId: string): Promise<ApprovalLevel[]> {
  const { data } = await listApprovalLevels(tenantId, { limit: MAX_APPROVAL_LEVELS, offset: 0 });
  return data.map((d) => ({ minValuePaise: d.minValuePaise, requiredRole: d.requiredRole }));
}

/** Run a domain assertion synchronously, mapping its DomainError to an HTTP status. */
function asHttp(status: number, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    if (err instanceof DomainError) throw new HttpError(status, err.code, err.message);
    throw err;
  }
}

export type Accepted = { id: string; status: string; correlationId: string };

// NOTE: this fires synchronously right after queue.publish(), i.e. BEFORE the
// async consumer has actually written the mutation to Postgres. Busting the
// list-cache prefix here would be pure overhead (an O(N) SCAN) with no
// correctness benefit -- a reader who hits the list in that window still only
// sees pre-mutation rows, since the write hasn't landed yet either way. The
// list staleness this contract mutation might otherwise cause is fixed where
// it actually matters: consumer.ts calls cache.invalidateResource() AFTER the
// DB transaction commits. This stays a narrow, cheap single-key eviction so a
// reader who already cached the old single-record view sees it drop a little
// sooner, at O(1) cost.
function inval(ctx: RequestContext, id: string): Promise<void> {
  return cache.invalidate(cache.makeKey(ctx.tenantId, "contract", id));
}

/** Load + tenant-scope a contract or 404. */
async function loadScoped(ctx: RequestContext, id: string) {
  const contract = await repo.findContractById(id);
  if (!contract || contract.tenantId !== ctx.tenantId) {
    throw new HttpError(404, "NOT_FOUND", "contract not found");
  }
  return contract;
}

/**
 * B9-contract (F74 pattern for every lifecycle transition): reject an illegal
 * transition synchronously with 409 INVALID_TRANSITION instead of a 202 the
 * worker can only dead-letter. The consumer re-checks under a row lock, which is
 * the authoritative guard against concurrent / duplicate commands.
 */
function assertTransition409(contract: { status: string | null }, to: ContractStatus): void {
  try {
    assertTransitionAllowed(contract.status ?? "draft", to);
  } catch (err) {
    if (err instanceof DomainError) throw new HttpError(409, err.code, err.message);
    throw err;
  }
}

/**
 * UX-R5 / DS-3 (status-aware actions): a closed or terminated contract is finished -- its milestones can no
 * longer be completed or marked late. Refused synchronously (409 CONTRACT_CLOSED) so the screen never queues a
 * command the record can no longer take.
 */
export { FINISHED_CONTRACT_STATUSES };
export function assertContractOpen(contract: { status: string | null }): void {
  if (FINISHED_CONTRACT_STATUSES.includes(contract.status ?? "")) {
    throw new HttpError(409, "CONTRACT_CLOSED", `a ${contract.status} contract takes no further milestone changes`);
  }
}

export async function createContract(ctx: RequestContext, body: CreateContractBody): Promise<Accepted> {
  // GAP-CONTRACTS-NEW-06: the expiry must not precede the start date. The DB
  // columns are both NOT NULL dates with no CHECK on their ordering, and the
  // queue-first write would otherwise persist a contract whose window is
  // inverted. Reject synchronously with a 400 so the officer sees it before a
  // round-trip. (ISO YYYY-MM-DD strings compare correctly lexicographically.)
  if (body.expiry < body.startDate) {
    throw new HttpError(400, "VALIDATION_FAILED", "expiry must be on or after startDate");
  }
  // GAP-CONTRACTS-NEW-05: reject a duplicate contract number up front with a
  // 409 instead of letting the queue consumer trip the UNIQUE(tenant_id,
  // contract_no) constraint asynchronously (which would surface only as a
  // failed/retrying message, never as feedback to the caller).
  const existing = await repo.findContractByTenantAndNo(ctx.tenantId, body.contractNo);
  if (existing) {
    throw new HttpError(409, "DUPLICATE_NUMBER", "a contract with this number already exists");
  }
  // D4c #25 (GAP-PROCUREMENT-CONTRACTS-NEW-06): a quoted purchase-order reference must
  // be a real PO in this tenant (needed for three-way match and audit). Checked with
  // procurement-service; if it cannot be asked, fail closed (retryable) rather than
  // accept an unverified reference.
  const poRef = body.poRef?.trim();
  if (poRef) {
    let po;
    try {
      po = await resolvePoRef(ctx.tenantId, poRef, ctx.correlationId);
    } catch (err) {
      if (err instanceof ProcurementUnavailableError) {
        throw new HttpError(503, "PO_VALIDATION_UNAVAILABLE", "the purchase order could not be verified right now; try again shortly");
      }
      throw err;
    }
    if (!po) throw new HttpError(422, "PO_NOT_FOUND", "the purchase order reference does not match any purchase order");
  }
  const id = randomUUID();
  // N-C6: the read above races; claim the number atomically so exactly one concurrent create is accepted.
  if (!(await repo.reserveContractNumber(ctx.tenantId, body.contractNo, id))) {
    throw new HttpError(409, "DUPLICATE_NUMBER", "a contract with this number already exists or is being created");
  }
  await queue.publish(COMMANDS.contractCreate, {
    messageId: id, type: COMMANDS.contractCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/** Approve a draft contract (checker). SoD: checker must differ from maker → synchronous 403. */
export async function approveContract(ctx: RequestContext, id: string, body: ApproveContractBody): Promise<Accepted> {
  const contract = await loadScoped(ctx, id);
  try {
    assertDistinctMakerChecker(contract.createdBy, ctx.actorId);
  } catch (err) {
    if (err instanceof DomainError) throw new HttpError(403, err.code, err.message);
    throw err;
  }
  assertTransition409(contract, "approved");
  // DEF-36: the approver must hold the matrix level for this contract's value.
  const levels = await loadMatrix(ctx.tenantId);
  asHttp(403, () => assertActorMeetsLevel(ctx.roles, contract.valueMinor, levels, "approve"));
  await queue.publish(COMMANDS.contractApprove, {
    messageId: randomUUID(), type: COMMANDS.contractApprove,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body, actorRoles: ctx.roles },
  });
  await inval(ctx, id);
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/** Activate an approved contract (bring it in force). */
export async function activateContract(ctx: RequestContext, id: string, body: ActivateContractBody): Promise<Accepted> {
  const contract = await loadScoped(ctx, id);
  assertTransition409(contract, "active");
  // DEF-36: bringing a contract in force is a second sign-off - distinct from the maker, and at the matrix level.
  asHttp(403, () => assertDistinctMakerChecker(contract.createdBy, ctx.actorId));
  const levels = await loadMatrix(ctx.tenantId);
  asHttp(403, () => assertActorMeetsLevel(ctx.roles, contract.valueMinor, levels, "activate"));
  // DEF-32: a high-value contract is brought in force only with legal clearance (consumer re-checks under the row lock).
  try {
    await assertLegalClearedForActivation(ctx.tenantId, { id: contract.id, contractNo: contract.contractNo, valueMinor: contract.valueMinor });
  } catch (err) {
    if (err instanceof DomainError) throw new HttpError(409, err.code, err.message);
    throw err;
  }
  await queue.publish(COMMANDS.contractActivate, {
    messageId: randomUUID(), type: COMMANDS.contractActivate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body, actorRoles: ctx.roles },
  });
  await inval(ctx, id);
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/** Close an active contract normally (obligations discharged). */
export async function closeContract(ctx: RequestContext, id: string, body: CloseContractBody): Promise<Accepted> {
  assertTransition409(await loadScoped(ctx, id), "closed");
  await queue.publish(COMMANDS.contractClose, {
    messageId: randomUUID(), type: COMMANDS.contractClose,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  await inval(ctx, id);
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/** Terminate a contract early (checker). SoD: terminator must differ from maker → synchronous 403. */
export async function terminateContract(ctx: RequestContext, id: string, body: TerminateContractBody): Promise<Accepted> {
  const contract = await loadScoped(ctx, id);
  try {
    assertDistinctMakerChecker(contract.createdBy, ctx.actorId);
  } catch (err) {
    if (err instanceof DomainError) throw new HttpError(403, err.code, err.message);
    throw err;
  }
  assertTransition409(contract, "terminated");
  await queue.publish(COMMANDS.contractTerminate, {
    messageId: randomUUID(), type: COMMANDS.contractTerminate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  await inval(ctx, id);
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * Amend (vary) an active contract. DEF-36: this is now only the REQUEST (maker). It records a pending
 * amendment and does NOT touch the contract; a distinct approver holding the approval-matrix level for the
 * CUMULATIVE amended value applies it through `approveAmendment`. F74: the state is checked synchronously
 * (tenant-scoped 404 / 409 INVALID_STATUS) rather than left to the worker.
 */
export async function amendContract(ctx: RequestContext, id: string, body: AmendContractBody): Promise<Accepted> {
  const contract = await loadScoped(ctx, id);
  asHttp(409, () => assertCanAmend(contract.status ?? "draft"));
  if (body.newExpiry && body.newExpiry < contract.startDate) {
    throw new HttpError(400, "VALIDATION_FAILED", "newExpiry must be on or after the contract start date");
  }
  if (await repo.hasPendingAmendment(id, ctx.tenantId)) {
    throw new HttpError(409, "AMENDMENT_PENDING", "another amendment on this contract is awaiting approval");
  }
  const amendmentId = randomUUID();
  await queue.publish(COMMANDS.contractAmend, {
    messageId: amendmentId, type: COMMANDS.contractAmend,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { amendmentId, id, tenantId: ctx.tenantId, ...body },
  });
  await inval(ctx, id);
  return { id: amendmentId, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * DEF-36: second-approver step. The approver must (a) differ from the requester (SoD) and (b) hold the
 * matrix level for the cumulative amended value: original + gross movement of applied amendments + this one.
 * The consumer re-checks both under the contract row lock.
 */
export async function approveAmendment(ctx: RequestContext, contractId: string, amendmentId: string, body: AmendmentDecisionBody): Promise<Accepted> {
  const contract = await loadScoped(ctx, contractId);
  asHttp(409, () => assertCanAmend(contract.status ?? "draft"));
  const amendment = await repo.findAmendmentById(amendmentId, contractId, ctx.tenantId);
  if (!amendment) throw new HttpError(404, "NOT_FOUND", "amendment not found");
  if (amendment.status !== "pending") {
    throw new HttpError(409, "AMENDMENT_NOT_PENDING", `amendment is already ${amendment.status}`);
  }
  asHttp(403, () => assertAmendmentApproverDistinct(amendment.createdBy, ctx.actorId));
  const levels = await loadMatrix(ctx.tenantId);
  const basis = cumulativeAmendmentBasis(contract.valueMinor, await repo.appliedAmendmentDeltas(contractId, ctx.tenantId), amendment.valueDelta);
  asHttp(403, () => assertActorMeetsLevel(ctx.roles, basis, levels, "approve amendment"));
  await queue.publish(COMMANDS.contractAmendApprove, {
    messageId: randomUUID(), type: COMMANDS.contractAmendApprove,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id: contractId, amendmentId, tenantId: ctx.tenantId, ...body, actorRoles: ctx.roles },
  });
  await inval(ctx, contractId);
  return { id: amendmentId, status: "accepted", correlationId: ctx.correlationId };
}

/** Reject (or withdraw) a pending amendment. The contract is never touched. */
export async function rejectAmendment(ctx: RequestContext, contractId: string, amendmentId: string, body: AmendmentDecisionBody): Promise<Accepted> {
  await loadScoped(ctx, contractId);
  const amendment = await repo.findAmendmentById(amendmentId, contractId, ctx.tenantId);
  if (!amendment) throw new HttpError(404, "NOT_FOUND", "amendment not found");
  if (amendment.status !== "pending") {
    throw new HttpError(409, "AMENDMENT_NOT_PENDING", `amendment is already ${amendment.status}`);
  }
  await queue.publish(COMMANDS.contractAmendReject, {
    messageId: randomUUID(), type: COMMANDS.contractAmendReject,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id: contractId, amendmentId, tenantId: ctx.tenantId, ...body },
  });
  await inval(ctx, contractId);
  return { id: amendmentId, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * Mark a draft contract as submitted to eOffice for administrative award approval.
 * The eFile itself is raised via the eOffice integration; once it is approved the
 * `contract.award.file_decided` callback (see eoffice-consumer) moves the contract
 * to `approved` (award signed). This transition makes the source state honest while
 * the file is under approval.
 */
export async function submitContractForApproval(ctx: RequestContext, id: string): Promise<Accepted> {
  assertTransition409(await loadScoped(ctx, id), "pending_approval");
  await queue.publish(COMMANDS.contractSubmitApproval, {
    messageId: randomUUID(), type: COMMANDS.contractSubmitApproval,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId },
  });
  await inval(ctx, id);
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/** Complete a milestone on time — queue-first CQRS write. */
export async function completeMilestone(
  ctx: RequestContext, contractId: string, milestoneId: string, body: CompleteMilestoneBody,
): Promise<Accepted> {
  assertContractOpen(await loadScoped(ctx, contractId));
  const milestone = await repo.findMilestoneById(milestoneId, contractId, ctx.tenantId);
  if (!milestone) throw new HttpError(404, "NOT_FOUND", "milestone not found");
  if (milestone.status === "completed" || milestone.status === "completed_late") {
    throw new HttpError(409, "ALREADY_COMPLETED", "milestone is already completed");
  }
  await queue.publish(COMMANDS.milestoneComplete, {
    messageId: randomUUID(), type: COMMANDS.milestoneComplete,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { contractId, milestoneId, tenantId: ctx.tenantId, achievedDate: body.achievedDate },
  });
  await inval(ctx, contractId);
  return { id: milestoneId, status: "accepted", correlationId: ctx.correlationId };
}

/** Mark milestone late with SLA penalty — queue-first CQRS write. */
export async function markMilestoneLate(
  ctx: RequestContext, contractId: string, milestoneId: string, body: MarkMilestoneLateBody,
): Promise<Accepted> {
  assertContractOpen(await loadScoped(ctx, contractId));
  const milestone = await repo.findMilestoneById(milestoneId, contractId, ctx.tenantId);
  if (!milestone) throw new HttpError(404, "NOT_FOUND", "milestone not found");
  if (milestone.status === "completed" || milestone.status === "completed_late") {
    throw new HttpError(409, "ALREADY_COMPLETED", "milestone is already completed");
  }
  await queue.publish(COMMANDS.milestoneMarkLate, {
    messageId: randomUUID(), type: COMMANDS.milestoneMarkLate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: {
      contractId, milestoneId, tenantId: ctx.tenantId,
      achievedDate: body.achievedDate, notes: body.notes ?? null,
    },
  });
  await inval(ctx, contractId);
  return { id: milestoneId, status: "accepted", correlationId: ctx.correlationId };
}

/** Register a performance bond / bank guarantee against an active or approved contract. */
export async function registerPerformanceBond(
  ctx: RequestContext, contractId: string, body: RegisterBondBody,
): Promise<Accepted> {
  const contract = await loadScoped(ctx, contractId);
  if (contract.status !== "active" && contract.status !== "approved") {
    throw new HttpError(409, "INVALID_STATUS", "bonds can only be registered on approved or active contracts");
  }
  if (body.validTo < body.validFrom) {
    throw new HttpError(400, "VALIDATION_FAILED", "validTo must be on or after validFrom");
  }
  const id = randomUUID();
  await queue.publish(COMMANDS.bondRegister, {
    messageId: id, type: COMMANDS.bondRegister,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, contractId, tenantId: ctx.tenantId, ...body },
  });
  await inval(ctx, contractId);
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/** Transition a held bond to released / claimed / forfeited. */
export async function transitionPerformanceBond(
  ctx: RequestContext, contractId: string, bondId: string, body: TransitionBondBody,
): Promise<Accepted> {
  await loadScoped(ctx, contractId);
  const bond = await repo.findBondById(bondId, contractId, ctx.tenantId);
  if (!bond) throw new HttpError(404, "NOT_FOUND", "performance bond not found");
  if (bond.status !== "held") {
    throw new HttpError(409, "INVALID_STATUS", `bond is already ${bond.status}`);
  }
  await queue.publish(COMMANDS.bondTransition, {
    messageId: randomUUID(), type: COMMANDS.bondTransition,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { contractId, bondId, tenantId: ctx.tenantId, toStatus: body.toStatus, notes: body.notes ?? null },
  });
  await inval(ctx, contractId);
  return { id: bondId, status: "accepted", correlationId: ctx.correlationId };
}
