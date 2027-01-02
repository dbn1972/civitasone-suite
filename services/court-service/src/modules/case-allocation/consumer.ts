import { NonRetryableError, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { markProcessed, versionedUpdate, VersionConflictError } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import { courtCaseAllocation, courtConflictRule } from "./schema.js";
import {
  AllocationDomainError, assertAllocationChecker, assertAllocationTransition, canonicalCandidates, deriveReallocationId,
  deriveTransferAllocationId, roundRobinPoolKey, selectOfficer, type AllocationMethod, type Candidate, type CaseFacts,
  type ConflictSubjectKind,
} from "./domain.js";

type Base = { tenantId: string };
type FactsP = Omit<CaseFacts, "caseId" | "courtId">;
type AllocateP = Base & { allocationId: string; caseId: string; method: AllocationMethod; candidates: Candidate[]; facts: CaseFacts; manualOfficerId: string | null; seed: string | null };
type DecideP = Base & { allocationId: string; decision: "approve" | "reject"; remarks?: string; expectedVersion: number };
type TransferP = Base & { allocationId: string; toOfficerId: string; toCourtId: string | null; toBenchId: string | null; reason: string; orderRef: string; partyIds: string[]; advocateIds: string[]; expectedVersion: number };
type RecuseP = Base & { allocationId: string; recusalId: string; reason: string; method: AllocationMethod; candidates: Candidate[]; manualOfficerId: string | null; facts: FactsP; seed: string | null; expectedVersion: number };
type DeclareP = Base & { id: string; officerId: string; subjectKind: ConflictSubjectKind; subjectRef: string; reason: string };
type WithdrawP = Base & { id: string; expectedVersion: number };

type Ctx = { tenantId: string; actorId: string; correlationId: string };
type Tx = Parameters<typeof markProcessed>[0];

const ctxOf = (p: Base, msg: CommandEnvelope<unknown>): Ctx => ({ tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId });

/** A lost optimistic-lock race is a permanent outcome — dead-letter, never retry. */
async function guarded(fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) {
    if (e instanceof VersionConflictError) throw new NonRetryableError(`ALLOCATION_VERSION_CONFLICT: ${e.message}`);
    if (e instanceof AllocationDomainError) throw new NonRetryableError(e.message);
    throw e;
  }
}

/**
 * Select → record → persist, all in the caller's tx. The decision row (method, inputs, candidate
 * evaluation, seed / draw / round-robin sequence, result, who/when, hash chain) is appended BEFORE
 * the allocation row that points at it.
 */
async function selectAndRecord(
  tx: Tx, ctx: Ctx, a: {
    allocationId: string; caseId: string; method: AllocationMethod; candidates: Candidate[]; facts: CaseFacts;
    manualOfficerId: string | null; seed: string | null; kind: "allocate" | "reallocate"; supersedesId: string | null;
  },
): Promise<{ status: "allocated" | "pending_approval"; officerId: string; courtId: string | null; benchId: string | null; decisionId: string; conflictCheckComplete: boolean }> {
  // Re-source parties server-side inside this tx (never trust the command's snapshot alone).
  const facts = await service.withServerPartiesTx(tx, ctx.tenantId, a.facts);
  a = { ...a, facts };
  const rule = await service.loadAllocationRuleTx(tx, ctx.tenantId, a.facts.caseTypeCode);
  if (!rule.enabledMethods.includes(a.method)) throw new NonRetryableError(`ALLOCATION_METHOD_DISABLED: '${a.method}'`);
  const exclusions = await service.buildExclusionsTx(tx, ctx.tenantId, a.caseId, a.candidates.map((c) => c.officerId), rule);
  const sequence = a.method === "round_robin" ? await repo.consumeSequenceTx(tx, ctx.tenantId, roundRobinPoolKey(a.facts)) : null;
  const selection = selectOfficer({ method: a.method, facts: a.facts, candidates: a.candidates, exclusions, seed: a.seed, sequence, manualOfficerId: a.manualOfficerId });
  const prov = service.factsProvenance(a.facts, exclusions);
  const manual = a.method === "manual_with_approval";
  const decision = await service.appendDecisionTx(tx, {
    tenantId: ctx.tenantId, caseId: a.caseId, allocationId: a.allocationId, kind: manual ? "propose" : a.kind, method: a.method,
    inputs: { facts: a.facts, factsProvenance: prov, candidates: canonicalCandidates(a.candidates), exclusions, manualOfficerId: a.manualOfficerId, rule },
    selection, chosen: { officerId: selection.chosenOfficerId, courtId: selection.chosenCourtId, benchId: selection.chosenBenchId },
    decidedBy: ctx.actorId,
  });
  const status = manual ? "pending_approval" : "allocated";
  await tx.insert(courtCaseAllocation).values({
    id: a.allocationId, tenantId: ctx.tenantId, caseId: a.caseId, method: a.method, status,
    courtId: selection.chosenCourtId, benchId: selection.chosenBenchId, officerId: selection.chosenOfficerId!,
    allocatedBy: ctx.actorId, supersedesId: a.supersedesId, lastDecisionId: decision.id,
    createdBy: ctx.actorId, updatedBy: ctx.actorId,
  }).onConflictDoNothing({ target: courtCaseAllocation.id });
  return { status, officerId: selection.chosenOfficerId!, courtId: selection.chosenCourtId, benchId: selection.chosenBenchId, decisionId: decision.id, conflictCheckComplete: prov.conflictCheckComplete === true };
}

/**
 * case-allocation consumers — each handler is ONE tenant-scoped tx: markProcessed dedupe →
 * read → NonRetryable on not-found/invalid → version-guarded write → decision + event + audit together.
 */
export function registerCaseAllocationConsumers(
  register: <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>) => void,
): void {
  register<AllocateP>(COMMANDS.allocateCase, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = ctxOf(p, msg);
      const active = await repo.getActiveAllocationForCaseTx(tx, p.tenantId, p.caseId);
      if (active) {
        if (active.id === p.allocationId) return; // replay of the same command
        throw new NonRetryableError(`ALLOCATION_ALREADY_EXISTS: case ${p.caseId} already has an active allocation`);
      }
      const r = await selectAndRecord(tx, ctx, { ...p, kind: "allocate", supersedesId: null });
      await service.emit(tx, ctx, r.status === "allocated" ? EVENTS.allocationAllocated : null,
        { allocationId: p.allocationId, caseId: p.caseId, method: p.method, officerId: r.officerId, courtId: r.courtId, benchId: r.benchId, decisionId: r.decisionId, kind: "allocated", conflictCheckComplete: r.conflictCheckComplete },
        { action: r.status === "allocated" ? "allocate_case" : "propose_manual_allocation", resourceType: "court_case_allocation", resourceId: p.allocationId });
    }));
  });

  register<DecideP>(COMMANDS.decideAllocation, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = ctxOf(p, msg);
      const cur = await repo.getAllocationTx(tx, p.tenantId, p.allocationId);
      if (!cur) throw new NonRetryableError(`ALLOCATION_NOT_FOUND: ${p.allocationId}`);
      const target = p.decision === "approve" ? "allocated" : "rejected";
      if (cur.status === target) return;
      try { assertAllocationChecker(cur.allocatedBy, msg.actorId); assertAllocationTransition(cur.status, target); }
      catch (e) { throw new NonRetryableError((e as Error).message); }
      const facts = await service.factsForAllocationTx(tx, p.tenantId, cur.caseId, cur.lastDecisionId, { partyIds: [], advocateIds: [] });
      const rule = await service.loadAllocationRuleTx(tx, p.tenantId, facts.caseTypeCode);
      const ex = await service.buildExclusionsTx(tx, p.tenantId, cur.caseId, [cur.officerId], rule);
      if (target === "allocated") {
        // Conflicts may have been declared since the proposal — re-check the named officer at approval time.
        const blocked = service.explicitBlock(cur.officerId, facts, ex);
        if (blocked) throw new NonRetryableError(`ALLOCATION_CONFLICT_OF_INTEREST: officer ${cur.officerId}: ${blocked}`);
      }
      const decision = await service.appendDecisionTx(tx, {
        tenantId: p.tenantId, caseId: cur.caseId, allocationId: cur.id, kind: p.decision, method: cur.method as AllocationMethod,
        inputs: { facts, factsProvenance: service.factsProvenance(facts, ex), proposedBy: cur.allocatedBy, proposalDecisionId: cur.lastDecisionId, remarks: p.remarks ?? null },
        selection: { rationale: `${p.decision} of manual allocation by ${msg.actorId}${p.remarks ? `: ${p.remarks}` : ""}` },
        chosen: { officerId: cur.officerId, courtId: cur.courtId, benchId: cur.benchId }, decidedBy: msg.actorId,
      });
      await versionedUpdate(tx, courtCaseAllocation, {
        id: cur.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { status: target, approvedBy: msg.actorId, approvedAt: new Date(), lastDecisionId: decision.id, updatedBy: msg.actorId, updatedAt: new Date() },
        entity: "court_case_allocation",
      });
      await service.emit(tx, ctx, target === "allocated" ? EVENTS.allocationAllocated : null,
        { allocationId: cur.id, caseId: cur.caseId, method: cur.method, officerId: cur.officerId, courtId: cur.courtId, benchId: cur.benchId, decisionId: decision.id, kind: "manual_approved", conflictCheckComplete: service.factsProvenance(facts, ex).conflictCheckComplete },
        { action: target === "allocated" ? "approve_manual_allocation" : "reject_manual_allocation", resourceType: "court_case_allocation", resourceId: cur.id });
    }));
  });

  register<TransferP>(COMMANDS.transferAllocation, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = ctxOf(p, msg);
      const cur = await repo.getAllocationTx(tx, p.tenantId, p.allocationId);
      if (!cur) throw new NonRetryableError(`ALLOCATION_NOT_FOUND: ${p.allocationId}`);
      if (cur.version !== p.expectedVersion) throw new NonRetryableError(`ALLOCATION_VERSION_CONFLICT: expected v${p.expectedVersion}, found v${cur.version}`);
      try { assertAllocationTransition(cur.status, "superseded"); } catch (e) { throw new NonRetryableError((e as Error).message); }
      const facts = await service.factsForAllocationTx(tx, p.tenantId, cur.caseId, cur.lastDecisionId, p);
      const rule = await service.loadAllocationRuleTx(tx, p.tenantId, facts.caseTypeCode);
      const ex = await service.buildExclusionsTx(tx, p.tenantId, cur.caseId, [p.toOfficerId], rule);
      const blocked = service.explicitBlock(p.toOfficerId, facts, ex);
      if (blocked) throw new NonRetryableError(`ALLOCATION_CONFLICT_OF_INTEREST: officer ${p.toOfficerId}: ${blocked}`);

      const newId = deriveTransferAllocationId(p.tenantId, cur.id, p.expectedVersion);
      await versionedUpdate(tx, courtCaseAllocation, {
        id: cur.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { status: "superseded", supersededReason: "transferred", updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_case_allocation",
      });
      const decision = await service.appendDecisionTx(tx, {
        tenantId: p.tenantId, caseId: cur.caseId, allocationId: newId, kind: "transfer", method: "transfer_order",
        inputs: { facts, factsProvenance: service.factsProvenance(facts, ex), fromAllocationId: cur.id, fromOfficerId: cur.officerId, fromCourtId: cur.courtId, toOfficerId: p.toOfficerId, toCourtId: p.toCourtId, toBenchId: p.toBenchId, orderRef: p.orderRef, reason: p.reason, exclusions: ex },
        selection: { rationale: `transfer order ${p.orderRef}: ${p.reason}` },
        chosen: { officerId: p.toOfficerId, courtId: p.toCourtId, benchId: p.toBenchId }, decidedBy: msg.actorId,
      });
      await tx.insert(courtCaseAllocation).values({
        id: newId, tenantId: p.tenantId, caseId: cur.caseId, method: "transfer_order", status: "allocated",
        courtId: p.toCourtId, benchId: p.toBenchId, officerId: p.toOfficerId, allocatedBy: msg.actorId, supersedesId: cur.id,
        orderRef: p.orderRef, reason: p.reason, lastDecisionId: decision.id, createdBy: msg.actorId, updatedBy: msg.actorId,
      }).onConflictDoNothing({ target: courtCaseAllocation.id });
      await service.emit(tx, ctx, EVENTS.allocationTransferred,
        { caseId: cur.caseId, fromAllocationId: cur.id, toAllocationId: newId, fromOfficerId: cur.officerId, toOfficerId: p.toOfficerId, toCourtId: p.toCourtId, toBenchId: p.toBenchId, orderRef: p.orderRef, reason: p.reason, decisionId: decision.id, conflictCheckComplete: service.factsProvenance(facts, ex).conflictCheckComplete },
        { action: "transfer_case", resourceType: "court_case_allocation", resourceId: newId });
    }));
  });

  register<RecuseP>(COMMANDS.recuseAllocation, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = ctxOf(p, msg);
      const cur = await repo.getAllocationTx(tx, p.tenantId, p.allocationId);
      if (!cur) throw new NonRetryableError(`ALLOCATION_NOT_FOUND: ${p.allocationId}`);
      if (cur.version !== p.expectedVersion) throw new NonRetryableError(`ALLOCATION_VERSION_CONFLICT: expected v${p.expectedVersion}, found v${cur.version}`);
      if (cur.status !== "allocated") throw new NonRetryableError(`ALLOCATION_INVALID_TRANSITION: allocation is '${cur.status}'`);
      const c = await repo.getCaseBasicsTx(tx, p.tenantId, cur.caseId);
      if (!c) throw new NonRetryableError(`CASE_NOT_FOUND: ${cur.caseId}`);
      const facts = service.buildFacts(cur.caseId, c, p.facts, await service.casePartyIdsTx(tx, p.tenantId, cur.caseId));

      await versionedUpdate(tx, courtCaseAllocation, {
        id: cur.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { status: "superseded", supersededReason: "recused", updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_case_allocation",
      });
      const newId = deriveReallocationId(p.tenantId, p.recusalId);
      await repo.insertRecusal(tx, {
        id: p.recusalId, tenantId: p.tenantId, caseId: cur.caseId, allocationId: cur.id, officerId: cur.officerId,
        reason: p.reason, declaredBy: msg.actorId, reallocationId: newId,
      });
      // The recusal row is now visible to buildExclusions, so the recused officer is excluded from the re-draw.
      const r = await selectAndRecord(tx, ctx, {
        allocationId: newId, caseId: cur.caseId, method: p.method, candidates: p.candidates, facts,
        manualOfficerId: p.manualOfficerId, seed: p.seed, kind: "reallocate", supersedesId: cur.id,
      });
      await service.emit(tx, ctx, EVENTS.allocationRecused,
        { caseId: cur.caseId, allocationId: cur.id, recusalId: p.recusalId, officerId: cur.officerId, reason: p.reason, reallocationId: newId },
        { action: "recuse_officer", resourceType: "court_case_allocation", resourceId: cur.id });
      await service.emit(tx, ctx, r.status === "allocated" ? EVENTS.allocationAllocated : null,
        { allocationId: newId, caseId: cur.caseId, method: p.method, officerId: r.officerId, courtId: r.courtId, benchId: r.benchId, decisionId: r.decisionId, kind: "reallocated", conflictCheckComplete: r.conflictCheckComplete },
        { action: r.status === "allocated" ? "reallocate_after_recusal" : "propose_manual_reallocation", resourceType: "court_case_allocation", resourceId: newId });
    }));
  });

  register<DeclareP>(COMMANDS.declareConflict, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = ctxOf(p, msg);
      const cur = await repo.getConflictTx(tx, p.tenantId, p.id);
      if (!cur) {
        await repo.insertConflict(tx, {
          id: p.id, tenantId: p.tenantId, officerId: p.officerId, subjectKind: p.subjectKind, subjectRef: p.subjectRef,
          reason: p.reason, createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      } else if (!cur.active) {
        await versionedUpdate(tx, courtConflictRule, {
          id: cur.id, tenantId: p.tenantId, expectedVersion: cur.version,
          set: { active: true, reason: p.reason, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_conflict_rule",
        });
      } else return; // already declared
      await service.emit(tx, ctx, EVENTS.allocationConflictDeclared,
        { conflictId: p.id, officerId: p.officerId, subjectKind: p.subjectKind, subjectRef: p.subjectRef, action: "declared" },
        { action: "declare_conflict_of_interest", resourceType: "court_conflict_rule", resourceId: p.id });
    }));
  });

  register<WithdrawP>(COMMANDS.withdrawConflict, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = ctxOf(p, msg);
      const cur = await repo.getConflictTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`ALLOCATION_CONFLICT_NOT_FOUND: ${p.id}`);
      if (!cur.active) return;
      await versionedUpdate(tx, courtConflictRule, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { active: false, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_conflict_rule",
      });
      await service.emit(tx, ctx, EVENTS.allocationConflictDeclared,
        { conflictId: p.id, officerId: cur.officerId, subjectKind: cur.subjectKind, subjectRef: cur.subjectRef, action: "withdrawn" },
        { action: "withdraw_conflict_of_interest", resourceType: "court_conflict_rule", resourceId: p.id });
    }));
  });
}
