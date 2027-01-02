/**
 * case-allocation service — transactional building blocks shared by commands (read-only
 * pre-checks) and consumers (authoritative writes). Every function takes the CALLER's tx; none
 * opens its own (no nested transactions).
 */
import { enqueue } from "../../shared/outbox.js";
import * as configRepo from "../config-registry/repo.js";
import * as repo from "./repo.js";
import {
  ALLOCATION_METHODS, ALLOCATION_RULE_NAMESPACE, GENESIS, decisionHash, lc, deriveDecisionId, isAllocationMethod,
  type AllocationMethod, type Candidate, type CaseFacts, type DecisionKind, type DecisionRecord, type Exclusions,
  explicitBlockReasons, type ConflictRuleInput, type ConflictSubjectKind, type SelectionResult, type CandidateEvaluation,
} from "./domain.js";

export type AllocationRule = { enabledMethods: AllocationMethod[]; workloadLimit: number | null };

/**
 * §47: allocation rule from config (`allocation_rule` namespace; key = case type, else `default`):
 *   { "enabledMethods": ["round_robin", ...], "workloadLimit": 250 }
 * No config ⇒ every implemented method is permitted and there is no workload ceiling.
 */
export async function loadAllocationRuleTx(tx: repo.Writer, tenantId: string, caseTypeCode: string | null): Promise<AllocationRule> {
  const keys = [...(caseTypeCode ? [caseTypeCode] : []), "default"];
  let raw: unknown;
  for (const k of keys) {
    raw = await configRepo.getConfigValueOnTx(tx, tenantId, ALLOCATION_RULE_NAMESPACE, k);
    if (raw !== undefined && raw !== null) break;
  }
  const v = (raw && typeof raw === "object" ? raw : {}) as { enabledMethods?: unknown; workloadLimit?: unknown };
  const enabled = Array.isArray(v.enabledMethods) ? v.enabledMethods.filter(isAllocationMethod) : [...ALLOCATION_METHODS];
  const limit = typeof v.workloadLimit === "number" && Number.isInteger(v.workloadLimit) && v.workloadLimit >= 0 ? v.workloadLimit : null;
  return { enabledMethods: enabled, workloadLimit: limit };
}

/** Exclusions (conflict rules, prior recusals, workload ceiling) for a candidate set, read inside `tx`. */
export async function buildExclusionsTx(
  tx: repo.Writer, tenantId: string, caseId: string, officerIds: string[], rule: AllocationRule, extraRecused: string[] = [],
): Promise<Exclusions> {
  const [rules, recused] = await Promise.all([
    repo.activeConflictsForOfficersTx(tx, tenantId, officerIds),
    repo.recusedOfficerIdsForCaseTx(tx, tenantId, caseId),
  ]);
  const conflictRules: ConflictRuleInput[] = rules.map((r) => ({
    officerId: r.officerId, subjectKind: r.subjectKind as ConflictSubjectKind, subjectRef: r.subjectRef, reason: r.reason,
  }));
  return {
    conflictRules,
    recusedOfficerIds: [...new Set([...recused, ...extraRecused])].sort(),
    defaultWorkloadLimit: rule.workloadLimit,
  };
}

/** Case facts from the validated body + the case row's own type/court (ids & codes only). */
export function buildFacts(
  caseId: string, c: { courtId: string | null; caseType: string | null },
  b: Pick<CaseFacts, "territorialCode" | "subjectCode" | "specialisationCodes" | "valuePaise" | "partyIds" | "advocateIds"> & { caseTypeCode: string | null },
  serverPartyIds: string[] = [],
): CaseFacts {
  return {
    caseId, courtId: c.courtId, caseTypeCode: c.caseType ?? b.caseTypeCode ?? null, territorialCode: b.territorialCode, /* the case row wins over the caller */
    subjectCode: b.subjectCode, specialisationCodes: [...b.specialisationCodes].sort(), valuePaise: b.valuePaise,
    partyIds: [...new Set([...b.partyIds, ...serverPartyIds].map(lc))].sort(), advocateIds: [...new Set(b.advocateIds.map(lc))].sort(),
  };
}

/**
 * Party ids for conflict matching are sourced SERVER-SIDE from `court.case_parties` (unioned with any
 * caller-supplied ids). Advocates have NO id in court-service (case_parties carries only advocate name /
 * Bar id), so advocate-kind conflict rules can only match caller-supplied ids — see `factsProvenance`.
 */
export async function casePartyIdsTx(tx: repo.Writer, tenantId: string, caseId: string): Promise<string[]> {
  return repo.listCasePartyIdsTx(tx, tenantId, caseId);
}

/** Server-side party union for facts that were built elsewhere (consumer re-derivation, transfer, approval). */
export async function withServerPartiesTx(tx: repo.Writer, tenantId: string, facts: CaseFacts): Promise<CaseFacts> {
  const server = await repo.listCasePartyIdsTx(tx, tenantId, facts.caseId);
  return { ...facts, partyIds: [...new Set([...facts.partyIds, ...server].map(lc))].sort() };
}

/**
 * Recorded on EVERY decision so a conflict check can never pass as more complete than it was:
 *  - party ids: server-sourced from case_parties (+ caller ids);
 *  - advocate ids: caller-supplied only (no server source exists) — if active advocate-kind rules exist for
 *    the officers considered and no advocate ids were supplied, those rules were NOT evaluable.
 */
export function factsProvenance(facts: CaseFacts, ex: Exclusions): Record<string, unknown> {
  const advocateRules = ex.conflictRules.filter((r) => r.subjectKind === "advocate").length;
  return {
    partyIds: "server_sourced_case_parties_union_caller_supplied",
    advocateIds: "caller_supplied_unverified",
    advocateConflictRulesUnevaluable: facts.advocateIds.length === 0 ? advocateRules : 0,
    conflictCheckComplete: !(facts.advocateIds.length === 0 && advocateRules > 0),
  };
}

/**
 * Append one immutable decision row, chained to the case's previous decision (§41).
 * `decidedAt` is truncated to ms so the hash recomputes identically from the stored timestamptz.
 */
export async function appendDecisionTx(
  tx: repo.Writer, args: {
    tenantId: string; caseId: string; allocationId: string; kind: DecisionKind; method: DecisionRecord["method"];
    inputs: Record<string, unknown>; selection: Partial<SelectionResult> & { rationale: string };
    chosen: { officerId: string | null; courtId: string | null; benchId: string | null };
    decidedBy: string;
  },
): Promise<{ id: string; caseSeq: number; hash: string }> {
  const prev = await repo.latestDecisionForCaseTx(tx, args.tenantId, args.caseId);
  const caseSeq = (prev?.caseSeq ?? 0) + 1;
  const decidedAt = new Date();
  const evaluation: CandidateEvaluation[] = args.selection.evaluation ?? [];
  const rec: DecisionRecord = {
    tenantId: args.tenantId, caseId: args.caseId, allocationId: args.allocationId, caseSeq, kind: args.kind, method: args.method,
    inputs: args.inputs, evaluation, seed: args.selection.seed ?? null, drawIndex: args.selection.drawIndex ?? null,
    drawDigest: args.selection.drawDigest ?? null, sequenceValue: args.selection.sequence ?? null,
    chosenOfficerId: args.chosen.officerId, chosenCourtId: args.chosen.courtId, chosenBenchId: args.chosen.benchId,
    rationale: args.selection.rationale, decidedBy: args.decidedBy, decidedAt: decidedAt.toISOString(), prevHash: prev?.decisionHash ?? GENESIS,
  };
  const hash = decisionHash(rec);
  const id = deriveDecisionId(args.tenantId, args.caseId, caseSeq);
  await repo.insertDecision(tx, {
    id, tenantId: args.tenantId, caseId: args.caseId, allocationId: args.allocationId, caseSeq, kind: args.kind, method: args.method,
    inputs: args.inputs, evaluation, seed: rec.seed, drawIndex: rec.drawIndex, drawDigest: rec.drawDigest, sequenceValue: rec.sequenceValue,
    chosenOfficerId: rec.chosenOfficerId, chosenCourtId: rec.chosenCourtId, chosenBenchId: rec.chosenBenchId,
    rationale: rec.rationale, decidedBy: args.decidedBy, decidedAt, prevHash: rec.prevHash!, decisionHash: hash,
  });
  return { id, caseSeq, hash };
}

/** Recompute-ready record from a stored decision row. */
export function toRecord(r: import("./schema.js").DecisionRow): DecisionRecord {
  return {
    tenantId: r.tenantId, caseId: r.caseId, allocationId: r.allocationId, caseSeq: r.caseSeq, kind: r.kind as DecisionKind,
    method: r.method as DecisionRecord["method"], inputs: r.inputs as Record<string, unknown>,
    evaluation: r.evaluation as CandidateEvaluation[], seed: r.seed, drawIndex: r.drawIndex, drawDigest: r.drawDigest,
    sequenceValue: r.sequenceValue === null ? null : Number(r.sequenceValue), chosenOfficerId: r.chosenOfficerId,
    chosenCourtId: r.chosenCourtId, chosenBenchId: r.chosenBenchId, rationale: r.rationale, decidedBy: r.decidedBy,
    decidedAt: r.decidedAt.toISOString(), prevHash: r.prevHash,
  };
}

export function candidatesOf(inputs: Record<string, unknown>): Candidate[] {
  return (inputs.candidates as Candidate[] | undefined) ?? [];
}

type Ctx = { tenantId: string; actorId: string; correlationId: string };

/** Event (optional) + §41 audit record, in the caller's tx (transactional outbox). */
export async function emit(
  tx: repo.Writer, ctx: Ctx, topic: string | null, payload: Record<string, unknown>,
  audit: { action: string; resourceType: string; resourceId: string },
): Promise<void> {
  const t = tx as never;
  if (topic) {
    await enqueue(t, { topic, eventType: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, payload });
  }
  await enqueue(t, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId,
    payload: { service: "court", ...audit, outcome: "success" },
  });
}

/** Hard-block reasons (conflict / recusal) for an explicitly named officer, as a readable string; null = clear. */
export function explicitBlock(officerId: string, facts: CaseFacts, ex: Exclusions): string | null {
  const r = explicitBlockReasons(officerId, facts, ex);
  return r.length ? r.join(", ") : null;
}

/**
 * The case facts as logged on an allocation's latest decision (every decision row carries
 * `inputs.facts`), unioned with any extra party/advocate ids supplied for a conflict re-check.
 */
export async function factsForAllocationTx(
  tx: repo.Writer, tenantId: string, caseId: string, lastDecisionId: string | null,
  extra: { partyIds: string[]; advocateIds: string[] },
): Promise<CaseFacts> {
  const d = lastDecisionId ? await repo.getDecisionTx(tx, tenantId, lastDecisionId) : undefined;
  const logged = (d?.inputs as { facts?: CaseFacts } | undefined)?.facts;
  const base: CaseFacts = logged ?? {
    caseId, courtId: null, caseTypeCode: null, territorialCode: null, subjectCode: null, specialisationCodes: [], valuePaise: null, partyIds: [], advocateIds: [],
  };
  const server = await repo.listCasePartyIdsTx(tx, tenantId, caseId);
  return {
    ...base,
    partyIds: [...new Set([...base.partyIds, ...extra.partyIds, ...server].map(lc))].sort(),
    advocateIds: [...new Set([...base.advocateIds, ...extra.advocateIds].map(lc))].sort(),
  };
}
