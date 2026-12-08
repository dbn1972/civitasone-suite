import { randomUUID } from "node:crypto";
import { NonRetryableError, type Queue, type Handler } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import { assertCanAmend, assertAmendmentApproverDistinct, assertTransitionAllowed, assertDistinctMakerChecker, computeMilestonePenalty, assertBondTransition, DomainError, FINISHED_CONTRACT_STATUSES } from "./domain.js";
import { assertActorMeetsLevel, cumulativeAmendmentBasis } from "../approvals/domain.js";
import { loadMatrix } from "./commands.js";
import { assertLegalCleared, hasLegalModule, isContractClearedTx, legalClearanceThresholdMinor } from "./legal-gate.js";
import { tenantScoped } from "../../shared/tenant-queue.js";

/** Postgres unique_violation (23505), as raised directly or wrapped in `cause`. */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: unknown; constraint_name?: unknown; cause?: { code?: unknown; constraint_name?: unknown } } | null | undefined;
  const hit = e?.code === "23505" ? e : e?.cause?.code === "23505" ? e.cause : null;
  if (!hit) return false;
  // When the driver reports the constraint, only the contract_no one is a duplicate-number rejection.
  const name = hit.constraint_name;
  return typeof name !== "string" || name.includes("contract_no");
}

const AUDIT_TOPIC = "audit.event.record";

/**
 * F74: a business-rule rejection (wrong state, illegal transition, SoD, bad
 * SLA/date input) is permanent — redelivering the command cannot make it valid,
 * but it CAN make it apply later once the contract has moved on (a refused
 * pre-activation amendment was applied after activation on live UAT). Every
 * DomainError raised by a contract handler is therefore rethrown as a
 * NonRetryableError, which every queue driver routes straight to the DLQ.
 * Not-found is thrown as NonRetryableError at its call site for the same reason
 * (the routes verify existence before publishing). Transient errors (DB, network)
 * are left untouched and still retry.
 */
export function rejectBusinessRulesPermanently(queue: Queue): Queue {
  return new Proxy(queue, {
    get(target, prop, receiver) {
      if (prop === "subscribe") {
        return <T>(topic: string, handler: Handler<T>, options?: Parameters<Queue["subscribe"]>[2]): void =>
          target.subscribe<T>(topic, async (msg) => {
            try {
              await handler(msg);
            } catch (err) {
              if (err instanceof DomainError) throw new NonRetryableError(err.message, err);
              throw err;
            }
          }, options);
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/**
 * DEF-36: authoritative matrix re-check under the contract row lock. The command layer stamps the actor's
 * roles on the payload (the queue carries only actorId); a payload without roles (legacy / system-driven)
 * is not level-checked here -- the HTTP command layer is the gate for every user-initiated path.
 */
async function recheckLevel(roles: string[] | undefined, value: bigint, tenantId: string, action: string): Promise<void> {
  if (!roles) return;
  assertActorMeetsLevel(roles, value, await loadMatrix(tenantId), action);
}

export function registerContractConsumers(rawQueue: Queue): void {
  const queue = rejectBusinessRulesPermanently(tenantScoped(rawQueue));
  // ── create → draft ──────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.contractCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; contractNo: string; vendorId: string; poRef?: string;
      title: string; valueMinor: number; currency?: string;
      startDate: string; expiry: string; slaTerms?: Record<string, unknown>;
      milestones?: Array<{ title: string; dueDate: string; amountMinor: number; currency?: string }>;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      try {
        await repo.insertContract(tx, {
          id: p.id, tenantId: p.tenantId, contractNo: p.contractNo, vendorId: p.vendorId,
          poRef: p.poRef ?? null, title: p.title, valueMinor: BigInt(p.valueMinor),
          currency: p.currency ?? "INR", startDate: p.startDate, expiry: p.expiry,
          status: "draft", slaTerms: p.slaTerms ?? null,
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      } catch (err) {
        // UNIQUE (tenant_id, contract_no): a duplicate contract number is a permanent business
        // rejection - redelivery can never make it valid (markProcessed already dedups true redelivery).
        if (isUniqueViolation(err)) {
          throw new NonRetryableError(`DUPLICATE_CONTRACT_NO: contract ${p.contractNo} already exists for this tenant`, err);
        }
        throw err;
      }
      if (p.milestones?.length) {
        const { contractMilestones } = await import("./schema.js");
        const milestoneRows = p.milestones.map((m) => ({
          id: randomUUID(), contractId: p.id, tenantId: p.tenantId,
          title: m.title, dueDate: m.dueDate, amountMinor: BigInt(m.amountMinor),
          currency: m.currency ?? "INR", status: "pending",
          achievedDate: null, createdBy: msg.actorId, updatedBy: msg.actorId,
        }));
        await tx.insert(contractMilestones).values(milestoneRows);
      }
      await enqueue(tx, {
        topic: EVENTS.contractCreated, eventType: EVENTS.contractCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { contractId: p.id, vendorId: p.vendorId, valueMinor: p.valueMinor, status: "draft" },
      });
      await audit(tx, msg, "create", "contract", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── approve: draft → approved (checker, SoD) ─────────────────────────────
  queue.subscribe(COMMANDS.contractApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const contract = await repo.findContractByIdForUpdateTx(tx, p.id); // B9: serialise lifecycle transitions
      if (!contract) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.id}`);
      assertDistinctMakerChecker(contract.createdBy, msg.actorId); // defense-in-depth
      assertTransitionAllowed(contract.status ?? "draft", "approved");
      await recheckLevel((msg.payload as { actorRoles?: string[] }).actorRoles, contract.valueMinor, msg.tenantId, "approve"); // DEF-36
      await repo.updateContract(tx, p.id, {
        status: "approved", updatedBy: msg.actorId, version: (contract.version ?? 1) + 1,
      });
      await enqueue(tx, {
        topic: EVENTS.contractApproved, eventType: EVENTS.contractApproved,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { contractId: p.id, approvedBy: msg.actorId },
      });
      await audit(tx, msg, "approve", "contract", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── activate: approved → active ──────────────────────────────────────────
  queue.subscribe(COMMANDS.contractActivate, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    // DEF-32: whether the tenant has Legal is asked outside the transaction (it may call admin-service), and only for a contract
    // at/above the threshold; the value is re-read under the row lock below.
    const pre = await repo.findContractById(p.id);
    const tenantHasLegal = pre && pre.valueMinor >= legalClearanceThresholdMinor() ? await hasLegalModule(msg.tenantId) : false;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const contract = await repo.findContractByIdForUpdateTx(tx, p.id); // B9: serialise lifecycle transitions
      if (!contract) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.id}`);
      assertTransitionAllowed(contract.status ?? "draft", "active");
      assertDistinctMakerChecker(contract.createdBy, msg.actorId); // DEF-36: activation is a second sign-off
      // DEF-32: legal clearance for a high-value contract (authoritative re-check under the row lock).
      assertLegalCleared({
        valueMinor: contract.valueMinor, tenantHasLegal,
        cleared: tenantHasLegal && contract.valueMinor >= legalClearanceThresholdMinor() ? await isContractClearedTx(tx, msg.tenantId, contract) : false,
      });
      await recheckLevel((msg.payload as { actorRoles?: string[] }).actorRoles, contract.valueMinor, msg.tenantId, "activate"); // DEF-36
      await repo.updateContract(tx, p.id, {
        status: "active", updatedBy: msg.actorId, version: (contract.version ?? 1) + 1,
      });
      await enqueue(tx, {
        topic: EVENTS.contractActivated, eventType: EVENTS.contractActivated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { contractId: p.id },
      });
      await audit(tx, msg, "activate", "contract", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── close: active → closed ───────────────────────────────────────────────
  queue.subscribe(COMMANDS.contractClose, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const contract = await repo.findContractByIdForUpdateTx(tx, p.id); // B9: serialise lifecycle transitions
      if (!contract) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.id}`);
      assertTransitionAllowed(contract.status ?? "draft", "closed");
      await repo.updateContract(tx, p.id, {
        status: "closed", updatedBy: msg.actorId, version: (contract.version ?? 1) + 1,
      });
      await enqueue(tx, {
        topic: EVENTS.contractClosed, eventType: EVENTS.contractClosed,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { contractId: p.id },
      });
      await audit(tx, msg, "close", "contract", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── terminate: draft|approved|active → terminated (checker, SoD) ─────────
  queue.subscribe(COMMANDS.contractTerminate, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const contract = await repo.findContractByIdForUpdateTx(tx, p.id); // B9: serialise lifecycle transitions
      if (!contract) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.id}`);
      assertDistinctMakerChecker(contract.createdBy, msg.actorId); // defense-in-depth
      assertTransitionAllowed(contract.status ?? "draft", "terminated");
      await repo.updateContract(tx, p.id, {
        status: "terminated", updatedBy: msg.actorId, version: (contract.version ?? 1) + 1,
      });
      await enqueue(tx, {
        topic: EVENTS.contractTerminated, eventType: EVENTS.contractTerminated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { contractId: p.id, reason: p.reason, terminatedBy: msg.actorId },
      });
      await audit(tx, msg, "terminate", "contract", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── amend: REQUEST a value/expiry variation (only when active) ───────────
  // DEF-36: records a PENDING amendment only. The contract is untouched until a distinct approver
  // holding the matrix level for the cumulative value approves it (contractAmendApprove below).
  queue.subscribe(COMMANDS.contractAmend, async (msg) => {
    const p = msg.payload as { amendmentId?: string; id: string; tenantId: string; reason: string; valueDelta: number; newExpiry?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const contract = await repo.findContractByIdForUpdateTx(tx, p.id); // F74: serialise concurrent amends
      if (!contract) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.id}`);
      assertCanAmend(contract.status ?? "draft");
      if (await repo.hasPendingAmendmentTx(tx, p.id, p.tenantId)) {
        throw new DomainError("AMENDMENT_PENDING", "another amendment on this contract is awaiting approval");
      }
      const amendmentNo = (await repo.countAmendments(tx, p.id)) + 1;
      await repo.insertAmendment(tx, {
        id: p.amendmentId ?? randomUUID(), contractId: p.id, tenantId: p.tenantId,
        amendmentNo, reason: p.reason, valueDelta: BigInt(p.valueDelta),
        newExpiry: p.newExpiry ?? null, approvedBy: null, status: "pending",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "amend_request", "contract", p.id);
    });
  });

  // ── amend approve: second approver applies a pending amendment ───────────
  queue.subscribe(COMMANDS.contractAmendApprove, async (msg) => {
    const p = msg.payload as { id: string; amendmentId: string; tenantId: string; actorRoles?: string[] };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const contract = await repo.findContractByIdForUpdateTx(tx, p.id);
      if (!contract) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.id}`);
      assertCanAmend(contract.status ?? "draft");
      const amendment = await repo.findAmendmentForUpdateTx(tx, p.amendmentId, p.id, p.tenantId);
      if (!amendment) throw new NonRetryableError(`AMENDMENT_NOT_FOUND: ${p.amendmentId}`);
      if (amendment.status !== "pending") throw new DomainError("AMENDMENT_NOT_PENDING", `amendment is already ${amendment.status}`);
      assertAmendmentApproverDistinct(amendment.createdBy, msg.actorId); // SoD
      const basis = cumulativeAmendmentBasis(contract.valueMinor, await repo.appliedAmendmentDeltasTx(tx, p.id, p.tenantId), amendment.valueDelta);
      await recheckLevel(p.actorRoles, basis, p.tenantId, "approve amendment"); // matrix on the cumulative cap
      await repo.updateAmendment(tx, amendment.id, {
        status: "approved", approvedBy: msg.actorId, updatedBy: msg.actorId, updatedAt: new Date(),
        version: (amendment.version ?? 1) + 1,
      });
      const patch: Record<string, unknown> = {
        valueMinor: contract.valueMinor + amendment.valueDelta,
        updatedBy: msg.actorId, version: (contract.version ?? 1) + 1,
      };
      if (amendment.newExpiry) patch["expiry"] = amendment.newExpiry;
      await repo.updateContract(tx, p.id, patch as any);
      await enqueue(tx, {
        topic: EVENTS.contractAmended, eventType: EVENTS.contractAmended,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { contractId: p.id, amendmentNo: amendment.amendmentNo, valueDelta: Number(amendment.valueDelta) },
      });
      await audit(tx, msg, "amend", "contract", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── amend reject / withdraw ──────────────────────────────────────────────
  queue.subscribe(COMMANDS.contractAmendReject, async (msg) => {
    const p = msg.payload as { id: string; amendmentId: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const contract = await repo.findContractByIdForUpdateTx(tx, p.id);
      if (!contract) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.id}`);
      const amendment = await repo.findAmendmentForUpdateTx(tx, p.amendmentId, p.id, p.tenantId);
      if (!amendment) throw new NonRetryableError(`AMENDMENT_NOT_FOUND: ${p.amendmentId}`);
      if (amendment.status !== "pending") throw new DomainError("AMENDMENT_NOT_PENDING", `amendment is already ${amendment.status}`);
      await repo.updateAmendment(tx, amendment.id, {
        status: "rejected", updatedBy: msg.actorId, updatedAt: new Date(), version: (amendment.version ?? 1) + 1,
      });
      await audit(tx, msg, "amend_reject", "contract", p.id);
    });
  });

  // ── submit for eOffice award approval: draft → pending_approval ──────────
  queue.subscribe(COMMANDS.contractSubmitApproval, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const contract = await repo.findContractByIdForUpdateTx(tx, p.id); // B9: serialise lifecycle transitions
      if (!contract || contract.tenantId !== p.tenantId) return;
      // Only a draft contract can be submitted to eOffice for award approval.
      assertTransitionAllowed(contract.status ?? "draft", "pending_approval");
      await repo.updateContract(tx, p.id, {
        status: "pending_approval", updatedBy: msg.actorId, version: (contract.version ?? 1) + 1,
      });
      await audit(tx, msg, "submit_for_eoffice_approval", "contract", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── milestone complete (on-time) ─────────────────────────────────────────
  queue.subscribe(COMMANDS.milestoneComplete, async (msg) => {
    const p = msg.payload as { contractId: string; milestoneId: string; tenantId: string; achievedDate: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // UX-R5: read under the contract row lock and re-assert it is still open -- the synchronous 409 in commands.ts
      // is check-then-act, so a milestone queued just before a terminate / close must not still be applied.
      const contract = await repo.findContractByIdForUpdateTx(tx, p.contractId);
      if (!contract || contract.tenantId !== p.tenantId) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.contractId}`);
      if (FINISHED_CONTRACT_STATUSES.includes(contract.status ?? "")) throw new NonRetryableError(`CONTRACT_CLOSED: a ${contract.status} contract takes no further milestone changes`);
      const milestone = await repo.findMilestoneByIdForUpdateTx(tx, p.milestoneId, p.contractId, p.tenantId); // B9: no double completion
      if (!milestone) throw new NonRetryableError(`MILESTONE_NOT_FOUND: ${p.milestoneId}`);
      if (milestone.status === "completed" || milestone.status === "completed_late") return;
      await repo.updateMilestone(tx, p.milestoneId, p.tenantId, {
        status: "completed",
        achievedDate: p.achievedDate,
        penaltyMinor: 0n,
        netPayableMinor: milestone.amountMinor,
        updatedBy: msg.actorId,
        version: (milestone.version ?? 1) + 1,
      });
      await enqueue(tx, {
        topic: EVENTS.milestoneCompleted, eventType: EVENTS.milestoneCompleted,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          contractId: p.contractId, milestoneId: p.milestoneId, status: "completed",
          achievedDate: p.achievedDate, penaltyMinor: "0", netPayableMinor: milestone.amountMinor.toString(),
        },
      });
      await audit(tx, msg, "milestone_complete", "milestone", p.milestoneId);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── milestone mark late (SLA penalty, bigint paise) ──────────────────────
  queue.subscribe(COMMANDS.milestoneMarkLate, async (msg) => {
    const p = msg.payload as {
      contractId: string; milestoneId: string; tenantId: string; achievedDate: string; notes?: string | null;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // UX-R5: read under the contract row lock and re-assert it is still open -- the synchronous 409 in commands.ts
      // is check-then-act, so a milestone queued just before a terminate / close must not still be applied.
      const contract = await repo.findContractByIdForUpdateTx(tx, p.contractId);
      if (!contract || contract.tenantId !== p.tenantId) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.contractId}`);
      if (FINISHED_CONTRACT_STATUSES.includes(contract.status ?? "")) throw new NonRetryableError(`CONTRACT_CLOSED: a ${contract.status} contract takes no further milestone changes`);
      const milestone = await repo.findMilestoneByIdForUpdateTx(tx, p.milestoneId, p.contractId, p.tenantId); // B9: no double completion
      if (!milestone) throw new NonRetryableError(`MILESTONE_NOT_FOUND: ${p.milestoneId}`);
      if (milestone.status === "completed" || milestone.status === "completed_late") return;

      const sla = (contract.slaTerms ?? {}) as Record<string, unknown>;
      const penaltyRatePct = typeof sla["penaltyRatePct"] === "number" ? sla["penaltyRatePct"] : 0.5;
      const maxPenaltyPct = typeof sla["maxPenaltyPct"] === "number" ? sla["maxPenaltyPct"] : 10;
      const result = computeMilestonePenalty({
        amountMinor: milestone.amountMinor,
        dueDate: milestone.dueDate,
        achievedDate: p.achievedDate,
        penaltyRatePct,
        maxPenaltyPct,
      });

      await repo.updateMilestone(tx, p.milestoneId, p.tenantId, {
        status: result.status,
        achievedDate: p.achievedDate,
        penaltyMinor: result.penaltyMinor,
        netPayableMinor: result.netPayableMinor,
        updatedBy: msg.actorId,
        version: (milestone.version ?? 1) + 1,
      });
      await enqueue(tx, {
        topic: EVENTS.milestoneCompleted, eventType: EVENTS.milestoneCompleted,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          contractId: p.contractId, milestoneId: p.milestoneId, status: result.status,
          achievedDate: p.achievedDate, delayDays: result.delayDays, delayWeeks: result.delayWeeks,
          penaltyMinor: result.penaltyMinor.toString(), netPayableMinor: result.netPayableMinor.toString(),
          notes: p.notes ?? null,
        },
      });
      await audit(tx, msg, "milestone_mark_late", "milestone", p.milestoneId);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── performance bond register ────────────────────────────────────────────
  queue.subscribe(COMMANDS.bondRegister, async (msg) => {
    const p = msg.payload as {
      id: string; contractId: string; tenantId: string; bondType: string; amountMinor: number;
      currency?: string; issuer: string; referenceNo: string; validFrom: string; validTo: string; notes?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const contract = await repo.findContractByIdTx(tx, p.contractId);
      if (!contract || contract.tenantId !== p.tenantId) throw new NonRetryableError(`CONTRACT_NOT_FOUND: ${p.contractId}`);
      await repo.insertBond(tx, {
        id: p.id, contractId: p.contractId, tenantId: p.tenantId,
        bondType: p.bondType, amountMinor: BigInt(p.amountMinor), currency: p.currency ?? "INR",
        issuer: p.issuer, referenceNo: p.referenceNo, validFrom: p.validFrom, validTo: p.validTo,
        status: "held", notes: p.notes ?? null, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.bondRegistered, eventType: EVENTS.bondRegistered,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { bondId: p.id, contractId: p.contractId, amountMinor: p.amountMinor, bondType: p.bondType },
      });
      await audit(tx, msg, "bond_register", "performance_bond", p.id);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });

  // ── performance bond transition ──────────────────────────────────────────
  queue.subscribe(COMMANDS.bondTransition, async (msg) => {
    const p = msg.payload as {
      contractId: string; bondId: string; tenantId: string; toStatus: "released" | "claimed" | "forfeited"; notes?: string | null;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const bond = await repo.findBondByIdForUpdateTx(tx, p.bondId, p.tenantId); // B9: no double transition
      if (!bond || bond.contractId !== p.contractId) throw new NonRetryableError(`BOND_NOT_FOUND: ${p.bondId}`);
      assertBondTransition(bond.status ?? "held", p.toStatus);
      await repo.updateBond(tx, p.bondId, p.tenantId, {
        status: p.toStatus,
        notes: p.notes ?? bond.notes,
        updatedBy: msg.actorId,
        version: (bond.version ?? 1) + 1,
      });
      await enqueue(tx, {
        topic: EVENTS.bondTransitioned, eventType: EVENTS.bondTransitioned,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { bondId: p.bondId, contractId: p.contractId, from: bond.status, to: p.toStatus },
      });
      await audit(tx, msg, "bond_transition", "performance_bond", p.bondId);
    });
    await cache.invalidateResource(msg.tenantId, "contract");
  });
}

async function audit(tx: any, msg: any, action: string, resourceType: string, resourceId: string): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "contract", action, resourceType, resourceId, outcome: "success" },
  });
}
