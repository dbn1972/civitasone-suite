/**
 * case-allocation pure domain (§16 Case Allocation, §41 audit, §47 externalised rules).
 *
 * Deterministic, I/O-free and LLM-free. An allocation decision is a PURE FUNCTION of its logged
 * inputs: (method, case facts, candidate set, exclusions, seed / round-robin sequence). Nothing
 * here reads a clock, `Math.random()` or the DB, so every decision can be re-derived — and
 * therefore audited — from the immutable decision row alone (see `verifyDecision`).
 *
 * Randomness is never ambient: the `random` method draws from SHA-256(seed | caseId | sorted
 * candidate ids). The seed is generated ONCE, at command time, with a CSPRNG, and is carried in
 * the command and persisted with the decision together with the drawn index and digest.
 *
 * Money: pecuniary thresholds are BigInt PAISE (carried as decimal strings across JSON).
 */
import { createHash } from "node:crypto";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";

// ─── Vocabulary ─────────────────────────────────────────────────────────────────

/**
 * The allocation algorithms the engine implements (§16). WHICH of them a tenant permits — and
 * the default workload ceiling — is DATA in the `allocation_rule` config namespace (§47);
 * officer eligibility data (jurisdiction / case types / value bands / specialisation / workload
 * limit, §8.2) is carried by the candidate set.
 */
export const ALLOCATION_METHODS = [
  "territorial_jurisdiction", "subject_jurisdiction", "case_type", "pecuniary_value",
  "round_robin", "workload_balancing", "officer_specialisation", "random", "manual_with_approval",
] as const;
export type AllocationMethod = typeof ALLOCATION_METHODS[number];

export const ALLOCATION_STATUSES = ["pending_approval", "allocated", "superseded", "rejected"] as const;
export type AllocationStatus = typeof ALLOCATION_STATUSES[number];
/** A case may have at most ONE allocation in these statuses (partial unique index). */
export const ACTIVE_STATUSES: readonly AllocationStatus[] = ["pending_approval", "allocated"];

export const DECISION_KINDS = ["allocate", "propose", "approve", "reject", "transfer", "reallocate"] as const;
export type DecisionKind = typeof DECISION_KINDS[number];

export const CONFLICT_SUBJECT_KINDS = ["case", "party", "advocate"] as const;
export type ConflictSubjectKind = typeof CONFLICT_SUBJECT_KINDS[number];

export const ALLOCATION_RULE_NAMESPACE = "allocation_rule";

export class AllocationDomainError extends Error {
  constructor(public readonly code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = "AllocationDomainError";
  }
}

// ─── Inputs ─────────────────────────────────────────────────────────────────────

/**
 * An officer eligible to be considered. This is the officer-module seam: today the caller
 * supplies it (stub); the court-officer module (§8.2 mapping: allocation rules, workload limit)
 * will supply it later without changing the decision logic. Officers/courts are ids only.
 */
export type Candidate = {
  officerId: string;
  courtId: string | null;
  benchId: string | null;
  active: boolean;
  currentWorkload: number;
  workloadLimit: number | null;
  territorialCodes: string[];
  subjectCodes: string[];
  caseTypeCodes: string[];
  specialisations: string[];
  /** BigInt paise as decimal strings; null = unbounded on that side. */
  minValuePaise: string | null;
  maxValuePaise: string | null;
};

export type CaseFacts = {
  caseId: string;
  courtId: string | null;
  caseTypeCode: string | null;
  territorialCode: string | null;
  subjectCode: string | null;
  specialisationCodes: string[];
  /** BigInt paise as a decimal string. */
  valuePaise: string | null;
  partyIds: string[];
  advocateIds: string[];
};

/** A standing conflict-of-interest rule, as persisted (court_conflict_rule). */
export type ConflictRuleInput = { officerId: string; subjectKind: ConflictSubjectKind; subjectRef: string; reason: string };

export type Exclusions = {
  conflictRules: ConflictRuleInput[];
  /** officers who have recused from THIS case. */
  recusedOfficerIds: string[];
  /** fallback ceiling when a candidate carries no workloadLimit of its own. */
  defaultWorkloadLimit: number | null;
};

export type SelectionInput = {
  method: AllocationMethod;
  facts: CaseFacts;
  candidates: Candidate[];
  exclusions: Exclusions;
  /** random: the logged seed. */
  seed: string | null;
  /** round_robin: the logged pool counter value consumed by this decision. */
  sequence: number | null;
  /** manual_with_approval: the allocator's pick. */
  manualOfficerId: string | null;
};

export type CandidateEvaluation = {
  officerId: string;
  courtId: string | null;
  benchId: string | null;
  currentWorkload: number;
  eligible: boolean;
  /** reason codes that made the candidate ineligible. */
  reasons: string[];
  /** non-blocking observations (manual override of the workload ceiling). */
  warnings: string[];
};

export type SelectionResult = {
  method: AllocationMethod;
  evaluation: CandidateEvaluation[];
  eligibleIds: string[];
  chosenOfficerId: string | null;
  chosenCourtId: string | null;
  chosenBenchId: string | null;
  rationale: string;
  seed: string | null;
  drawIndex: number | null;
  drawDigest: string | null;
  sequence: number | null;
};

// ─── Small pure helpers ─────────────────────────────────────────────────────────

export function isAllocationMethod(v: unknown): v is AllocationMethod {
  return typeof v === "string" && (ALLOCATION_METHODS as readonly string[]).includes(v);
}

/** Decimal-string → BigInt paise. Throws on anything that is not a non-negative integer string. */
export function parsePaise(v: string, label = "amount"): bigint {
  if (!/^\d{1,30}$/.test(v)) throw new AllocationDomainError("ALLOCATION_INVALID", `${label} must be a non-negative integer paise string`);
  return BigInt(v);
}

function byOfficerId<T extends { officerId: string }>(a: T, b: T): number {
  return a.officerId < b.officerId ? -1 : a.officerId > b.officerId ? 1 : 0;
}

/** Stable JSON: object keys sorted recursively; the basis of every hash below. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

export const sha256Hex = (s: string): string => createHash("sha256").update(s).digest("hex");

/** Candidates in canonical (officerId) order — the order every method and every log uses. */
export function canonicalCandidates(cs: Candidate[]): Candidate[] {
  return [...cs].sort(byOfficerId);
}

// ─── Deterministic random draw ──────────────────────────────────────────────────

/**
 * SHA-256(seed | caseId | sorted candidate ids) → first 64 bits mod n. Reproducible from the
 * logged (seed, caseId, candidate set). (64-bit modulo bias is < 2^-40 for any realistic n.)
 */
export function drawIndex(seed: string, caseId: string, sortedEligibleIds: string[]): { index: number; digest: string } {
  if (sortedEligibleIds.length === 0) throw new AllocationDomainError("ALLOCATION_NO_ELIGIBLE_CANDIDATE", "cannot draw from an empty candidate set");
  const h = createHash("sha256").update(`${seed}|${caseId}|${sortedEligibleIds.join(",")}`).digest();
  return { index: Number(h.readBigUInt64BE(0) % BigInt(sortedEligibleIds.length)), digest: h.toString("hex") };
}

// ─── Eligibility ────────────────────────────────────────────────────────────────

const R = {
  INACTIVE: "OFFICER_INACTIVE",
  CONFLICT: "CONFLICT_OF_INTEREST",
  RECUSED: "RECUSED_FROM_CASE",
  WORKLOAD: "WORKLOAD_LIMIT_REACHED",
  TERRITORY: "TERRITORIAL_JURISDICTION_MISMATCH",
  SUBJECT: "SUBJECT_JURISDICTION_MISMATCH",
  CASE_TYPE: "CASE_TYPE_MISMATCH",
  VALUE: "VALUE_OUTSIDE_BAND",
  VALUE_MISSING: "CASE_VALUE_MISSING",
  SPECIALISATION: "NO_SPECIALISATION_MATCH",
} as const;

/** UUIDs compare case-insensitively: a hard block must not be defeated by `ABC…` vs `abc…`. */
export const lc = (s: string): string => s.toLowerCase();
const sameId = (a: string, b: string): boolean => lc(a) === lc(b);
const hasId = (list: string[], id: string): boolean => list.some((x) => sameId(x, id));

export function conflictMatches(rule: ConflictRuleInput, facts: CaseFacts): boolean {
  switch (rule.subjectKind) {
    case "case": return sameId(rule.subjectRef, facts.caseId);
    case "party": return hasId(facts.partyIds, rule.subjectRef);
    case "advocate": return hasId(facts.advocateIds, rule.subjectRef);
  }
}

function inBand(valuePaise: string, min: string | null, max: string | null): boolean {
  const v = parsePaise(valuePaise, "valuePaise");
  if (min !== null && v < parsePaise(min, "minValuePaise")) return false;
  if (max !== null && v > parsePaise(max, "maxValuePaise")) return false;
  return true;
}

function evaluate(method: AllocationMethod, facts: CaseFacts, c: Candidate, ex: Exclusions): CandidateEvaluation {
  const reasons: string[] = [];
  const warnings: string[] = [];
  if (!c.active) reasons.push(R.INACTIVE);
  if (ex.conflictRules.some((r) => sameId(r.officerId, c.officerId) && conflictMatches(r, facts))) reasons.push(R.CONFLICT);
  if (hasId(ex.recusedOfficerIds, c.officerId)) reasons.push(R.RECUSED);
  const limit = c.workloadLimit ?? ex.defaultWorkloadLimit;
  if (limit !== null && c.currentWorkload >= limit) {
    // A judicial allocator may knowingly exceed the ceiling (the approval step is the control): warn only.
    (method === "manual_with_approval" ? warnings : reasons).push(R.WORKLOAD);
  }
  switch (method) {
    case "territorial_jurisdiction":
      if (!facts.territorialCode || !c.territorialCodes.includes(facts.territorialCode)) reasons.push(R.TERRITORY);
      break;
    case "subject_jurisdiction":
      if (!facts.subjectCode || !c.subjectCodes.includes(facts.subjectCode)) reasons.push(R.SUBJECT);
      break;
    case "case_type":
      if (!facts.caseTypeCode || !c.caseTypeCodes.includes(facts.caseTypeCode)) reasons.push(R.CASE_TYPE);
      break;
    case "pecuniary_value":
      if (facts.valuePaise === null) reasons.push(R.VALUE_MISSING);
      else if (!inBand(facts.valuePaise, c.minValuePaise, c.maxValuePaise)) reasons.push(R.VALUE);
      break;
    case "officer_specialisation":
      if (!facts.specialisationCodes.some((s) => c.specialisations.includes(s))) reasons.push(R.SPECIALISATION);
      break;
    default: break; // round_robin / workload_balancing / random / manual: baseline rules only
  }
  return { officerId: c.officerId, courtId: c.courtId, benchId: c.benchId, currentWorkload: c.currentWorkload, eligible: reasons.length === 0, reasons, warnings };
}

/** Evaluate every candidate (canonical order) under `method`. */
export function evaluateCandidates(method: AllocationMethod, facts: CaseFacts, candidates: Candidate[], ex: Exclusions): CandidateEvaluation[] {
  return canonicalCandidates(candidates).map((c) => evaluate(method, facts, c, ex));
}

// ─── Selection (the decision) ───────────────────────────────────────────────────

/**
 * Pick the officer. Deterministic in its arguments:
 *   - jurisdiction / case_type / pecuniary_value / officer_specialisation: eligibility filter, then
 *     the documented tie-break — (specialisation: most matches first), lowest workload, lowest id;
 *   - workload_balancing: lowest current workload, then lowest id;
 *   - round_robin: eligible[sequence mod n] in officerId order (the pool counter is logged);
 *   - random: eligible[drawIndex(seed, caseId, eligible)] (seed + draw logged);
 *   - manual_with_approval: the allocator's pick, validated against the hard exclusions.
 * Throws ALLOCATION_NO_ELIGIBLE_CANDIDATE / ALLOCATION_INVALID — never returns a guess.
 */
export function selectOfficer(input: SelectionInput): SelectionResult {
  const { method, facts, candidates, exclusions } = input;
  if (candidates.length === 0) throw new AllocationDomainError("ALLOCATION_NO_ELIGIBLE_CANDIDATE", "the candidate set is empty");
  const evaluation = evaluateCandidates(method, facts, candidates, exclusions);
  const eligible = evaluation.filter((e) => e.eligible);
  const eligibleIds = eligible.map((e) => e.officerId);
  const base = { method, evaluation, eligibleIds, seed: null as string | null, drawIndex: null as number | null, drawDigest: null as string | null, sequence: null as number | null };
  const finish = (officerId: string, rationale: string, extra: Partial<typeof base> = {}): SelectionResult => {
    const c = candidates.find((x) => x.officerId === officerId)!;
    return { ...base, ...extra, chosenOfficerId: officerId, chosenCourtId: c.courtId, chosenBenchId: c.benchId, rationale };
  };
  const fail = (): never => {
    const why = evaluation.map((e) => `${e.officerId}:${e.reasons.join("+")}`).join("; ");
    throw new AllocationDomainError("ALLOCATION_NO_ELIGIBLE_CANDIDATE", `no eligible officer for method '${method}' (${why})`);
  };

  if (method === "manual_with_approval") {
    if (!input.manualOfficerId) throw new AllocationDomainError("ALLOCATION_INVALID", "manual allocation requires officerId");
    const pick = evaluation.find((e) => sameId(e.officerId, input.manualOfficerId!));
    if (!pick) throw new AllocationDomainError("ALLOCATION_INVALID", `officer ${input.manualOfficerId} is not in the candidate set`);
    if (!pick.eligible) throw new AllocationDomainError("ALLOCATION_NO_ELIGIBLE_CANDIDATE", `officer ${pick.officerId} is excluded: ${pick.reasons.join(", ")}`);
    return finish(pick.officerId, `manual pick of ${pick.officerId}${pick.warnings.length ? ` (override: ${pick.warnings.join(", ")})` : ""}; awaiting approval`);
  }
  if (eligible.length === 0) return fail();

  if (method === "round_robin") {
    if (input.sequence === null || !Number.isInteger(input.sequence) || input.sequence < 0) throw new AllocationDomainError("ALLOCATION_INVALID", "round_robin requires the logged pool sequence");
    const idx = input.sequence % eligible.length;
    return finish(eligible[idx]!.officerId, `round-robin slot ${input.sequence} mod ${eligible.length} = ${idx}`, { sequence: input.sequence });
  }
  if (method === "random") {
    if (!input.seed) throw new AllocationDomainError("ALLOCATION_INVALID", "random requires a logged seed");
    const d = drawIndex(input.seed, facts.caseId, eligibleIds);
    return finish(eligible[d.index]!.officerId, `seeded draw index ${d.index} of ${eligible.length}`, { seed: input.seed, drawIndex: d.index, drawDigest: d.digest });
  }

  const matches = (e: CandidateEvaluation): number => {
    if (method !== "officer_specialisation") return 0;
    const c = candidates.find((x) => x.officerId === e.officerId)!;
    return facts.specialisationCodes.filter((s) => c.specialisations.includes(s)).length;
  };
  const ranked = [...eligible].sort((a, b) =>
    matches(b) - matches(a) || a.currentWorkload - b.currentWorkload || (a.officerId < b.officerId ? -1 : 1));
  const top = ranked[0]!;
  return finish(top.officerId, `${method}: best of ${eligible.length} eligible by ${method === "officer_specialisation" ? "specialisation matches, " : ""}lowest workload (${top.currentWorkload}), then officer id`);
}

// ─── Decision record: hash chain + verification ─────────────────────────────────

export type DecisionRecord = {
  tenantId: string;
  caseId: string;
  allocationId: string;
  caseSeq: number;
  kind: DecisionKind;
  method: AllocationMethod | "transfer_order";
  /** everything selectOfficer needs (facts, candidates, exclusions, manualOfficerId) or the transfer/decision particulars. */
  inputs: Record<string, unknown>;
  evaluation: CandidateEvaluation[];
  seed: string | null;
  drawIndex: number | null;
  drawDigest: string | null;
  sequenceValue: number | null;
  chosenOfficerId: string | null;
  chosenCourtId: string | null;
  chosenBenchId: string | null;
  rationale: string;
  decidedBy: string;
  decidedAt: string; // ISO-8601 UTC
  prevHash: string | null;
};

export const GENESIS = "0".repeat(64);

/** Tamper-evident hash over the whole record, chained to the previous decision on the same case. */
export function decisionHash(r: DecisionRecord): string {
  return sha256Hex(canonicalJson({ ...r, prevHash: r.prevHash ?? GENESIS }));
}

export type Verification = { hashOk: boolean; reproducible: boolean | null; recomputedOfficerId: string | null; detail: string };

/**
 * Re-derive a stored decision from its logged inputs. `reproducible` is null for decisions that
 * are explicit orders rather than algorithmic selections (manual / transfer / approve / reject).
 */
export function verifyDecision(r: DecisionRecord, storedHash: string): Verification {
  const hashOk = decisionHash(r) === storedHash;
  const algorithmic = (r.kind === "allocate" || r.kind === "reallocate") && r.method !== "transfer_order" && r.method !== "manual_with_approval";
  if (!algorithmic) return { hashOk, reproducible: null, recomputedOfficerId: null, detail: "explicit order — own hash checked only (chain linkage is reported separately as chainOk/seqOk)" };
  const i = r.inputs as { facts: CaseFacts; candidates: Candidate[]; exclusions: Exclusions };
  try {
    const out = selectOfficer({
      method: r.method as AllocationMethod, facts: i.facts, candidates: i.candidates, exclusions: i.exclusions,
      seed: r.seed, sequence: r.sequenceValue, manualOfficerId: null,
    });
    const same = out.chosenOfficerId === r.chosenOfficerId && out.drawIndex === r.drawIndex && out.drawDigest === r.drawDigest;
    return { hashOk, reproducible: same, recomputedOfficerId: out.chosenOfficerId, detail: same ? "decision re-derived identically from logged inputs" : "recomputed result DIFFERS from the logged result" };
  } catch (e) {
    return { hashOk, reproducible: false, recomputedOfficerId: null, detail: (e as Error).message };
  }
}

// ─── Lifecycle + maker-checker ──────────────────────────────────────────────────

const TRANSITIONS: Record<AllocationStatus, readonly AllocationStatus[]> = {
  pending_approval: ["allocated", "rejected"],
  allocated: ["superseded"],
  superseded: [],
  rejected: [],
};

export function assertAllocationTransition(from: string, to: AllocationStatus): void {
  if (!(from in TRANSITIONS) || !TRANSITIONS[from as AllocationStatus].includes(to)) {
    throw new AllocationDomainError("ALLOCATION_INVALID_TRANSITION", `cannot move an allocation from '${from}' to '${to}'`);
  }
}

/** Manual-with-approval is maker-checker: the approver must not be the officer who proposed it. */
export function assertAllocationChecker(allocatedBy: string | null, approverId: string): void {
  if (allocatedBy && lc(allocatedBy) === lc(approverId)) {
    throw new AllocationDomainError("MAKER_CHECKER_VIOLATION", "the approver must differ from the user who proposed the manual allocation");
  }
}

// ─── Deterministic ids ──────────────────────────────────────────────────────────

const det = (tenantId: string, key: string): string => deterministicId(COURT_NAMESPACE, `${tenantId}:${key}`);
export const deriveAllocationId = (tenantId: string, caseId: string, attempt: number): string => det(tenantId, `alloc:${caseId}:${attempt}`);
export const deriveDecisionId = (tenantId: string, caseId: string, caseSeq: number): string => det(tenantId, `alloc-decision:${caseId}:${caseSeq}`);
export const deriveConflictId = (tenantId: string, officerId: string, kind: string, ref: string): string => det(tenantId, `alloc-conflict:${officerId}:${kind}:${ref}`);
export const deriveRecusalId = (tenantId: string, allocationId: string, version: number): string => det(tenantId, `alloc-recusal:${allocationId}:${version}`);
export const deriveReallocationId = (tenantId: string, recusalId: string): string => det(tenantId, `alloc-realloc:${recusalId}`);
export const deriveTransferAllocationId = (tenantId: string, allocationId: string, version: number): string => det(tenantId, `alloc-transfer:${allocationId}:${version}`);

/** round-robin pool key: one independent rotation per (case court, case type). */
export const roundRobinPoolKey = (facts: CaseFacts): string => `rr:${facts.courtId ?? "-"}:${facts.caseTypeCode ?? "-"}`;

/** Hard blocks for an explicitly named officer (transfer / approval): conflict of interest or prior recusal. */
export function explicitBlockReasons(officerId: string, facts: CaseFacts, ex: Exclusions): string[] {
  const out: string[] = [];
  if (ex.conflictRules.some((r) => sameId(r.officerId, officerId) && conflictMatches(r, facts))) out.push(R.CONFLICT);
  if (hasId(ex.recusedOfficerIds, officerId)) out.push(R.RECUSED);
  return out;
}

/**
 * Chain linkage as a CHAIN (the row hash already covers its own prev_hash, so this is what catches a
 * rewritten-and-rehashed row): seq 1 must link to GENESIS; seq N must have a predecessor N-1 whose
 * decision_hash equals this row's prev_hash.
 */
export function verifyChainLink(caseSeq: number, prevHash: string, predecessor: { caseSeq: number; decisionHash: string } | undefined): { chainOk: boolean; seqOk: boolean } {
  if (caseSeq === 1) return { chainOk: prevHash === GENESIS, seqOk: true };
  const seqOk = !!predecessor && predecessor.caseSeq === caseSeq - 1;
  return { seqOk, chainOk: seqOk && predecessor!.decisionHash === prevHash };
}
