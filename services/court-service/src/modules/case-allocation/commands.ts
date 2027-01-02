import { randomBytes } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { httpError, HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  AllocationDomainError, assertAllocationChecker, assertAllocationTransition, deriveAllocationId, deriveConflictId, deriveRecusalId,
  selectOfficer, type AllocationMethod, type Candidate, type CaseFacts,
} from "./domain.js";
import {
  allocateBody, decideBody, transferBody, recuseBody, declareConflictBody, versionBody,
  type AllocateBody, type DecideBody, type TransferBody, type RecuseBody, type DeclareConflictBody,
} from "./validators.js";

async function publish(ctx: RequestContext, topic: string, messageId: string, payload: Record<string, unknown>): Promise<void> {
  await queue.publish(topic, {
    messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { ...payload, tenantId: ctx.tenantId },
  });
}
const mid = (ctx: RequestContext, key: string): string => deterministicId(COURT_NAMESPACE, `${ctx.tenantId}:${key}`);

/** Domain `Error("CODE: msg")` → an honest 4xx now, instead of a 202 that would dead-letter later. */
function domainToHttp(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
  const msg = (e as Error).message ?? String(e);
  const code = e instanceof AllocationDomainError ? e.code : (/^([A-Z_]+):/.exec(msg)?.[1] ?? "ALLOCATION_INVALID");
  return new HttpError(code === "MAKER_CHECKER_VIOLATION" ? 403 : 422, code, msg);
}

function checkVersion(current: { version: number }, expected: number): void {
  if (current.version !== expected) throw httpError("ALLOCATION_VERSION_CONFLICT", `Expected version ${expected}, found ${current.version}`);
}

/** CSPRNG seed, generated once HERE and carried in the command + persisted with the decision. */
const newSeed = (): string => randomBytes(16).toString("hex");

type Tx = repo.Writer;

/**
 * Read-only pre-check shared by allocate and recuse: method enabled by tenant rule, candidates
 * survive the exclusions (conflict / recusal / workload / method filter). Dry-run uses a fixed
 * seed/sequence purely to prove ≥1 eligible officer exists — it is never persisted.
 */
async function precheckSelection(
  tx: Tx, ctx: RequestContext, a: { caseId: string; method: AllocationMethod; candidates: Candidate[]; facts: CaseFacts; manualOfficerId: string | null; extraRecused?: string[] },
): Promise<void> {
  const rule = await service.loadAllocationRuleTx(tx, ctx.tenantId, a.facts.caseTypeCode);
  if (!rule.enabledMethods.includes(a.method)) throw httpError("ALLOCATION_METHOD_DISABLED", `allocation method '${a.method}' is not enabled for this tenant/case type`);
  const exclusions = await service.buildExclusionsTx(tx, ctx.tenantId, a.caseId, a.candidates.map((c) => c.officerId), rule, a.extraRecused ?? []);
  try {
    selectOfficer({ method: a.method, facts: a.facts, candidates: a.candidates, exclusions, seed: "dry-run", sequence: 0, manualOfficerId: a.manualOfficerId });
  } catch (e) { throw domainToHttp(e); }
}

// ─── Allocate ───────────────────────────────────────────────────────────────────

export async function allocateCase(ctx: RequestContext, input: AllocateBody) {
  const b = allocateBody.parse(input);
  const pre = await scopedRead(async (tx) => {
    const c = await repo.getCaseBasicsTx(tx, ctx.tenantId, b.caseId);
    if (!c) throw httpError("CASE_NOT_FOUND", `Case not found: ${b.caseId}`);
    if (await repo.getActiveAllocationForCaseTx(tx, ctx.tenantId, b.caseId)) {
      throw httpError("ALLOCATION_ALREADY_EXISTS", "the case already has an active allocation — use transfer or recusal");
    }
    const facts = service.buildFacts(b.caseId, c, b, await service.casePartyIdsTx(tx, ctx.tenantId, b.caseId));
    await precheckSelection(tx, ctx, { caseId: b.caseId, method: b.method, candidates: b.candidates, facts, manualOfficerId: b.manualOfficerId ?? null });
    return { facts, attempt: await repo.countAllocationsForCaseTx(tx, ctx.tenantId, b.caseId) };
  });
  const allocationId = deriveAllocationId(ctx.tenantId, b.caseId, pre.attempt);
  await publish(ctx, COMMANDS.allocateCase, mid(ctx, `alloc-allocate:${allocationId}`), {
    allocationId, caseId: b.caseId, method: b.method, candidates: b.candidates, facts: pre.facts,
    manualOfficerId: b.manualOfficerId ?? null,
    // Random allocation: the seed is minted ONCE by a CSPRNG here, rides the command, and is persisted
    // with the decision — the draw is reproducible, never ambient. Callers cannot choose the seed.
    seed: b.method === "random" ? newSeed() : null,
  });
  return { accepted: true as const, allocationId };
}

// ─── Manual allocation: maker-checker decision ──────────────────────────────────

export async function decideAllocation(ctx: RequestContext, id: string, input: DecideBody) {
  const b = decideBody.parse(input);
  const cur = await repo.getAllocation(ctx.tenantId, id);
  if (!cur) throw httpError("ALLOCATION_NOT_FOUND", `Allocation not found: ${id}`);
  // Maker-checker is unconditional (never skipped by the idempotent-retry path).
  try { assertAllocationChecker(cur.allocatedBy, ctx.actorId); } catch (e) { throw domainToHttp(e); }
  const target = b.decision === "approve" ? "allocated" : "rejected";
  if (cur.status !== target) {
    checkVersion(cur, b.expectedVersion);
    try { assertAllocationTransition(cur.status, target); } catch (e) { throw domainToHttp(e); }
  }
  await publish(ctx, COMMANDS.decideAllocation, mid(ctx, `alloc-decide:${id}:${b.decision}:${b.expectedVersion}`), { allocationId: id, ...b });
  return { accepted: true as const, allocationId: id };
}

// ─── Transfer order ─────────────────────────────────────────────────────────────

export async function transferAllocation(ctx: RequestContext, id: string, input: TransferBody) {
  const b = transferBody.parse(input);
  const cur = await repo.getAllocation(ctx.tenantId, id);
  if (!cur) throw httpError("ALLOCATION_NOT_FOUND", `Allocation not found: ${id}`);
  checkVersion(cur, b.expectedVersion);
  if (cur.status !== "allocated") throw httpError("ALLOCATION_INVALID_TRANSITION", `only an 'allocated' case can be transferred (is '${cur.status}')`);
  if (b.toOfficerId === cur.officerId) throw httpError("ALLOCATION_INVALID", "a transfer must name a different officer");
  await scopedRead(async (tx) => {
    const facts = await service.factsForAllocationTx(tx, ctx.tenantId, cur.caseId, cur.lastDecisionId, b);
    const rule = await service.loadAllocationRuleTx(tx, ctx.tenantId, facts.caseTypeCode);
    const ex = await service.buildExclusionsTx(tx, ctx.tenantId, cur.caseId, [b.toOfficerId], rule);
    const blocked = service.explicitBlock(b.toOfficerId, facts, ex);
    if (blocked) throw httpError("ALLOCATION_CONFLICT_OF_INTEREST", `officer ${b.toOfficerId} cannot take the case: ${blocked}`);
  });
  await publish(ctx, COMMANDS.transferAllocation, mid(ctx, `alloc-transfer:${id}:${b.expectedVersion}`), { allocationId: id, ...b });
  return { accepted: true as const, allocationId: id };
}

// ─── Recusal (+ re-allocation) ──────────────────────────────────────────────────

export async function recuseAllocation(ctx: RequestContext, id: string, input: RecuseBody) {
  const b = recuseBody.parse(input);
  const cur = await repo.getAllocation(ctx.tenantId, id);
  if (!cur) throw httpError("ALLOCATION_NOT_FOUND", `Allocation not found: ${id}`);
  checkVersion(cur, b.expectedVersion);
  if (cur.status !== "allocated") throw httpError("ALLOCATION_INVALID_TRANSITION", `only an 'allocated' case can be recused from (is '${cur.status}')`);
  if (b.officerId && b.officerId !== cur.officerId) throw httpError("ALLOCATION_INVALID", "officerId must be the officer currently allocated to the case");
  await scopedRead(async (tx) => {
    const c = await repo.getCaseBasicsTx(tx, ctx.tenantId, cur.caseId);
    if (!c) throw httpError("CASE_NOT_FOUND", `Case not found: ${cur.caseId}`);
    const facts = service.buildFacts(cur.caseId, c, b, await service.casePartyIdsTx(tx, ctx.tenantId, cur.caseId));
    await precheckSelection(tx, ctx, {
      caseId: cur.caseId, method: b.method, candidates: b.candidates, facts, manualOfficerId: b.manualOfficerId ?? null, extraRecused: [cur.officerId],
    });
  });
  const recusalId = deriveRecusalId(ctx.tenantId, id, b.expectedVersion);
  await publish(ctx, COMMANDS.recuseAllocation, mid(ctx, `alloc-recuse:${id}:${b.expectedVersion}`), {
    allocationId: id, recusalId, reason: b.reason, method: b.method, candidates: b.candidates, manualOfficerId: b.manualOfficerId ?? null,
    facts: { caseTypeCode: b.caseTypeCode, territorialCode: b.territorialCode, subjectCode: b.subjectCode, specialisationCodes: b.specialisationCodes,
      valuePaise: b.valuePaise, partyIds: b.partyIds, advocateIds: b.advocateIds },
    expectedVersion: b.expectedVersion,
    seed: b.method === "random" ? newSeed() : null,
  });
  return { accepted: true as const, allocationId: id, recusalId };
}

// ─── Conflict-of-interest rules ─────────────────────────────────────────────────

export async function declareConflict(ctx: RequestContext, input: DeclareConflictBody) {
  const b = declareConflictBody.parse(input);
  const id = deriveConflictId(ctx.tenantId, b.officerId, b.subjectKind, b.subjectRef);
  await publish(ctx, COMMANDS.declareConflict, mid(ctx, `alloc-conflict-declare:${id}:${(await repo.getConflict(ctx.tenantId, id))?.version ?? 0}`), { id, ...b });
  return { accepted: true as const, conflictId: id };
}

export async function withdrawConflict(ctx: RequestContext, id: string, input: { expectedVersion: number }) {
  const b = versionBody.parse(input);
  const cur = await repo.getConflict(ctx.tenantId, id);
  if (!cur) throw httpError("ALLOCATION_CONFLICT_NOT_FOUND", `Conflict rule not found: ${id}`);
  checkVersion(cur, b.expectedVersion);
  await publish(ctx, COMMANDS.withdrawConflict, mid(ctx, `alloc-conflict-withdraw:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, conflictId: id };
}
