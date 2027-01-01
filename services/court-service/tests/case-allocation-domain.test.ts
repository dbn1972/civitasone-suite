/**
 * case-allocation pure domain (§16): every method, exclusions, deterministic/auditable randomness,
 * decision hash-chain + re-derivation, lifecycle, maker-checker. No DB, no clock, no Math.random.
 */
import { describe, it, expect, vi } from "vitest";
import {
  ALLOCATION_METHODS, selectOfficer, drawIndex, evaluateCandidates, decisionHash, verifyDecision, canonicalJson, GENESIS,
  assertAllocationChecker, assertAllocationTransition, AllocationDomainError, roundRobinPoolKey,
  deriveAllocationId, explicitBlockReasons, verifyChainLink,
  type Candidate, type CaseFacts, type Exclusions, type DecisionRecord, type AllocationMethod,
} from "../src/modules/case-allocation/domain.js";

const COURT_JAIPUR = "c0000000-0000-4000-8000-000000000001"; // District & Sessions Court, Jaipur
const COURT_JODHPUR = "c0000000-0000-4000-8000-000000000002";
const O = {
  sharma: "a0000000-0000-4000-8000-000000000001", // Smt. Anita Sharma, ADJ
  verma: "a0000000-0000-4000-8000-000000000002",  // Shri R. K. Verma, Civil Judge (Sr. Div.)
  khan: "a0000000-0000-4000-8000-000000000003",   // Shri Imran Khan, Civil Judge (Jr. Div.)
};
const PARTY_RAMESH = "b0000000-0000-4000-8000-0000000000a1";
const CASE = "d0000000-0000-4000-8000-000000000001";

const cand = (officerId: string, o: Partial<Candidate> = {}): Candidate => ({
  officerId, courtId: COURT_JAIPUR, benchId: null, active: true, currentWorkload: 10, workloadLimit: null,
  territorialCodes: [], subjectCodes: [], caseTypeCodes: [], specialisations: [], minValuePaise: null, maxValuePaise: null, ...o,
});
const facts = (o: Partial<CaseFacts> = {}): CaseFacts => ({
  caseId: CASE, courtId: COURT_JAIPUR, caseTypeCode: "CIVIL_SUIT", territorialCode: "RJ-JAI", subjectCode: "PROPERTY",
  specialisationCodes: ["PROPERTY"], valuePaise: "50000000", partyIds: [], advocateIds: [], ...o,
});
const noEx: Exclusions = { conflictRules: [], recusedOfficerIds: [], defaultWorkloadLimit: null };
const sel = (method: AllocationMethod, candidates: Candidate[], o: { f?: CaseFacts; ex?: Exclusions; seed?: string | null; sequence?: number | null; manual?: string | null } = {}) =>
  selectOfficer({ method, facts: o.f ?? facts(), candidates, exclusions: o.ex ?? noEx, seed: o.seed ?? null, sequence: o.sequence ?? null, manualOfficerId: o.manual ?? null });

describe("vocabulary", () => {
  it("implements every §16 method", () => {
    expect([...ALLOCATION_METHODS].sort()).toEqual([
      "case_type", "manual_with_approval", "officer_specialisation", "pecuniary_value", "random", "round_robin",
      "subject_jurisdiction", "territorial_jurisdiction", "workload_balancing",
    ]);
  });
});

describe("jurisdiction / case type / specialisation filters", () => {
  it("territorial jurisdiction picks the officer whose territory covers the case", () => {
    const r = sel("territorial_jurisdiction", [
      cand(O.sharma, { territorialCodes: ["RJ-JOD"], courtId: COURT_JODHPUR }), cand(O.verma, { territorialCodes: ["RJ-JAI"] }),
    ]);
    expect(r.chosenOfficerId).toBe(O.verma);
    expect(r.evaluation.find((e) => e.officerId === O.sharma)?.reasons).toEqual(["TERRITORIAL_JURISDICTION_MISMATCH"]);
  });
  it("subject jurisdiction / case type filter; ties break on lowest workload then officer id", () => {
    const cs = [cand(O.sharma, { subjectCodes: ["PROPERTY"], currentWorkload: 40 }), cand(O.verma, { subjectCodes: ["PROPERTY"], currentWorkload: 12 }), cand(O.khan, { subjectCodes: ["FAMILY"] })];
    expect(sel("subject_jurisdiction", cs).chosenOfficerId).toBe(O.verma);
    const ct = [cand(O.verma, { caseTypeCodes: ["CIVIL_SUIT"], currentWorkload: 5 }), cand(O.sharma, { caseTypeCodes: ["CIVIL_SUIT"], currentWorkload: 5 })];
    expect(sel("case_type", ct).chosenOfficerId).toBe(O.sharma); // equal workload ⇒ lowest id
  });
  it("officer specialisation prefers the most matches, then workload", () => {
    const f = facts({ specialisationCodes: ["LAND_ACQUISITION", "TENANCY"] });
    const r = sel("officer_specialisation", [
      cand(O.sharma, { specialisations: ["TENANCY"], currentWorkload: 1 }), cand(O.verma, { specialisations: ["TENANCY", "LAND_ACQUISITION"], currentWorkload: 50 }),
      cand(O.khan, { specialisations: ["CRIMINAL"] }),
    ], { f });
    expect(r.chosenOfficerId).toBe(O.verma);
    expect(r.evaluation.find((e) => e.officerId === O.khan)?.reasons).toContain("NO_SPECIALISATION_MATCH");
  });
});

describe("pecuniary value bands (BigInt paise)", () => {
  const bands = [
    cand(O.khan, { minValuePaise: null, maxValuePaise: "100000000" }),        // up to ₹10,00,000
    cand(O.verma, { minValuePaise: "100000001", maxValuePaise: "1000000000" }), // ₹10,00,000.01 – ₹1,00,00,000
    cand(O.sharma, { minValuePaise: "1000000001", maxValuePaise: null }),      // above ₹1 crore
  ];
  it.each([["50000000", O.khan], ["100000000", O.khan], ["100000001", O.verma], ["9007199254740993000", O.sharma]])("value %s paise → %s", (v, who) => {
    expect(sel("pecuniary_value", bands, { f: facts({ valuePaise: v }) }).chosenOfficerId).toBe(who);
  });
  it("a missing case value makes nobody eligible", () => {
    expect(() => sel("pecuniary_value", bands, { f: facts({ valuePaise: null }) })).toThrow(/no eligible officer/);
  });
});

describe("workload balancing + workload limit (§8.2)", () => {
  it("least loaded wins; an officer at/over their limit is excluded", () => {
    const cs = [cand(O.sharma, { currentWorkload: 3, workloadLimit: 3 }), cand(O.verma, { currentWorkload: 20 }), cand(O.khan, { currentWorkload: 25 })];
    const r = sel("workload_balancing", cs);
    expect(r.chosenOfficerId).toBe(O.verma);
    expect(r.evaluation.find((e) => e.officerId === O.sharma)?.reasons).toEqual(["WORKLOAD_LIMIT_REACHED"]);
  });
  it("the tenant default ceiling applies when the officer has none", () => {
    const ex: Exclusions = { ...noEx, defaultWorkloadLimit: 15 };
    expect(sel("workload_balancing", [cand(O.verma, { currentWorkload: 20 }), cand(O.khan, { currentWorkload: 14 })], { ex }).chosenOfficerId).toBe(O.khan);
  });
});

describe("conflict of interest + recusal exclusions", () => {
  it("a party conflict excludes the officer; a case-scoped rule and a prior recusal do too", () => {
    const cs = [cand(O.sharma, { currentWorkload: 1 }), cand(O.verma, { currentWorkload: 2 }), cand(O.khan, { currentWorkload: 3 })];
    const ex: Exclusions = {
      conflictRules: [
        { officerId: O.sharma, subjectKind: "party", subjectRef: PARTY_RAMESH, reason: "related to petitioner Ramesh Meena" },
        { officerId: O.verma, subjectKind: "case", subjectRef: CASE, reason: "earlier appeared as counsel" },
      ], recusedOfficerIds: [], defaultWorkloadLimit: null,
    };
    const r = sel("workload_balancing", cs, { f: facts({ partyIds: [PARTY_RAMESH] }), ex });
    expect(r.chosenOfficerId).toBe(O.khan);
    expect(r.evaluation.filter((e) => !e.eligible).map((e) => e.reasons)).toEqual([["CONFLICT_OF_INTEREST"], ["CONFLICT_OF_INTEREST"]]);
    const r2 = sel("workload_balancing", cs, { ex: { ...noEx, recusedOfficerIds: [O.sharma, O.verma] } });
    expect(r2.chosenOfficerId).toBe(O.khan);
  });
  it("a conflict on an unrelated party does not exclude", () => {
    const ex: Exclusions = { ...noEx, conflictRules: [{ officerId: O.sharma, subjectKind: "party", subjectRef: PARTY_RAMESH, reason: "x" }] };
    expect(sel("workload_balancing", [cand(O.sharma, { currentWorkload: 1 }), cand(O.verma)], { ex }).chosenOfficerId).toBe(O.sharma);
  });
  it("an inactive officer is never eligible; all-excluded ⇒ typed error, not a guess", () => {
    expect(() => sel("random", [cand(O.sharma, { active: false })], { seed: "s" })).toThrowError(AllocationDomainError);
    expect(explicitBlockReasons(O.sharma, facts({ partyIds: [PARTY_RAMESH] }), { ...noEx, conflictRules: [{ officerId: O.sharma, subjectKind: "party", subjectRef: PARTY_RAMESH, reason: "x" }], recusedOfficerIds: [O.sharma] }))
      .toEqual(["CONFLICT_OF_INTEREST", "RECUSED_FROM_CASE"]);
  });
});

describe("round robin (logged sequence)", () => {
  const cs = [cand(O.khan), cand(O.sharma), cand(O.verma)]; // canonical order: sharma, verma, khan
  it("rotates over the eligible set in officer-id order and logs the sequence it consumed", () => {
    const seq = [0, 1, 2, 3, 4].map((n) => sel("round_robin", cs, { sequence: n }));
    expect(seq.map((r) => r.chosenOfficerId)).toEqual([O.sharma, O.verma, O.khan, O.sharma, O.verma]);
    expect(seq.map((r) => r.sequence)).toEqual([0, 1, 2, 3, 4]);
  });
  it("requires a logged sequence", () => {
    expect(() => sel("round_robin", cs, { sequence: null })).toThrow(/logged pool sequence/);
  });
  it("pool key is per (court, case type)", () => {
    expect(roundRobinPoolKey(facts())).toBe(`rr:${COURT_JAIPUR}:CIVIL_SUIT`);
  });
});

describe("random allocation is deterministic from its LOGGED seed — never ambient", () => {
  const cs = [cand(O.sharma), cand(O.verma), cand(O.khan)];
  it("same inputs + seed ⇒ identical result, draw index and digest (repeat 50×)", () => {
    const first = sel("random", cs, { seed: "7f3a9c0de1b24a55" });
    for (let i = 0; i < 50; i++) {
      const again = sel("random", [...cs].reverse(), { seed: "7f3a9c0de1b24a55" }); // input order is irrelevant
      expect(again.chosenOfficerId).toBe(first.chosenOfficerId);
      expect(again.drawIndex).toBe(first.drawIndex);
      expect(again.drawDigest).toBe(first.drawDigest);
    }
    expect(first.seed).toBe("7f3a9c0de1b24a55");
  });
  it("the logged draw is exactly SHA-256(seed|caseId|eligible ids) mod n", () => {
    const r = sel("random", cs, { seed: "abc" });
    const d = drawIndex("abc", CASE, r.eligibleIds);
    expect(r.drawIndex).toBe(d.index);
    expect(r.drawDigest).toBe(d.digest);
    expect(r.eligibleIds[d.index]).toBe(r.chosenOfficerId);
  });
  it("different seeds spread over all officers; it never touches Math.random", () => {
    const spy = vi.spyOn(Math, "random");
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) seen.add(sel("random", cs, { seed: `seed-${i}` }).chosenOfficerId!);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(seen.size).toBe(3);
  });
  it("requires a seed", () => {
    expect(() => sel("random", cs, { seed: null })).toThrow(/logged seed/);
  });
});

describe("manual allocation", () => {
  const cs = [cand(O.sharma, { currentWorkload: 99, workloadLimit: 50 }), cand(O.verma)];
  it("picks the named officer; a workload breach is a recorded warning (approval is the control)", () => {
    const r = sel("manual_with_approval", cs, { manual: O.sharma });
    expect(r.chosenOfficerId).toBe(O.sharma);
    expect(r.evaluation.find((e) => e.officerId === O.sharma)?.warnings).toEqual(["WORKLOAD_LIMIT_REACHED"]);
  });
  it("a conflicted officer cannot be picked; pick must be in the candidate set", () => {
    const ex: Exclusions = { ...noEx, conflictRules: [{ officerId: O.verma, subjectKind: "case", subjectRef: CASE, reason: "x" }] };
    expect(() => sel("manual_with_approval", cs, { manual: O.verma, ex })).toThrow(/excluded/);
    expect(() => sel("manual_with_approval", cs, { manual: O.khan })).toThrow(/not in the candidate set/);
    expect(() => sel("manual_with_approval", cs, { manual: null })).toThrow(/requires officerId/);
  });
});

describe("decision record: hash chain + re-derivation (§41)", () => {
  const cs = [cand(O.sharma), cand(O.verma), cand(O.khan)];
  const rec = (method: AllocationMethod, o: { seed?: string; sequence?: number } = {}): { r: DecisionRecord; hash: string } => {
    const ex = noEx; const f = facts();
    const s = selectOfficer({ method, facts: f, candidates: cs, exclusions: ex, seed: o.seed ?? null, sequence: o.sequence ?? null, manualOfficerId: null });
    const r: DecisionRecord = {
      tenantId: "t", caseId: CASE, allocationId: deriveAllocationId("t", CASE, 0), caseSeq: 1, kind: "allocate", method,
      inputs: { facts: f, candidates: cs, exclusions: ex }, evaluation: s.evaluation, seed: s.seed, drawIndex: s.drawIndex, drawDigest: s.drawDigest,
      sequenceValue: s.sequence, chosenOfficerId: s.chosenOfficerId, chosenCourtId: s.chosenCourtId, chosenBenchId: s.chosenBenchId,
      rationale: s.rationale, decidedBy: O.sharma, decidedAt: "2027-01-02T10:00:00.000Z", prevHash: GENESIS,
    };
    return { r, hash: decisionHash(r) };
  };
  it.each([["random", { seed: "s-1" }], ["round_robin", { sequence: 4 }], ["workload_balancing", {}]] as const)("%s decision re-derives identically from its logged inputs", (m, o) => {
    const { r, hash } = rec(m, o);
    expect(verifyDecision(r, hash)).toMatchObject({ hashOk: true, reproducible: true, recomputedOfficerId: r.chosenOfficerId });
  });
  it("any tampering breaks the hash; a doctored result is no longer reproducible", () => {
    const { r, hash } = rec("random", { seed: "s-2" });
    expect(verifyDecision({ ...r, rationale: "edited" }, hash).hashOk).toBe(false);
    const other = cs.find((c) => c.officerId !== r.chosenOfficerId)!.officerId;
    const forged = { ...r, chosenOfficerId: other };
    const v = verifyDecision(forged, decisionHash(forged));
    expect(v.hashOk).toBe(true);
    expect(v.reproducible).toBe(false);
  });
  it("canonicalJson is key-order independent", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [1, { z: 1, y: 2 }] } })).toBe(canonicalJson({ a: { c: [1, { y: 2, z: 1 }], d: 2 }, b: 1 }));
  });
  it("evaluateCandidates lists every candidate in canonical order", () => {
    expect(evaluateCandidates("random", facts(), [cand(O.khan), cand(O.sharma)], noEx).map((e) => e.officerId)).toEqual([O.sharma, O.khan]);
  });
});

describe("lifecycle + maker-checker", () => {
  it("allowed transitions only", () => {
    expect(() => assertAllocationTransition("pending_approval", "allocated")).not.toThrow();
    expect(() => assertAllocationTransition("pending_approval", "rejected")).not.toThrow();
    expect(() => assertAllocationTransition("allocated", "superseded")).not.toThrow();
    expect(() => assertAllocationTransition("allocated", "rejected")).toThrow(/cannot move/);
    expect(() => assertAllocationTransition("superseded", "allocated")).toThrow(/cannot move/);
  });
  it("the approver must differ from the proposer", () => {
    expect(() => assertAllocationChecker(O.sharma, O.sharma)).toThrow(/MAKER_CHECKER_VIOLATION/);
    expect(() => assertAllocationChecker(O.sharma, O.verma)).not.toThrow();
    // an IdP emitting an uppercase `sub` must not let the proposer approve their own allocation
    expect(() => assertAllocationChecker(O.sharma, O.sharma.toUpperCase())).toThrow(/MAKER_CHECKER_VIOLATION/);
    expect(() => assertAllocationChecker(O.sharma.toUpperCase(), O.sharma)).toThrow(/MAKER_CHECKER_VIOLATION/);
  });
  it("allocation ids are deterministic per (tenant, case, attempt)", () => {
    expect(deriveAllocationId("t", CASE, 0)).toBe(deriveAllocationId("t", CASE, 0));
    expect(deriveAllocationId("t", CASE, 0)).not.toBe(deriveAllocationId("t", CASE, 1));
  });
});

describe("UUID case-insensitivity: hard blocks cannot be bypassed by casing", () => {
  const UP = (id: string) => id.toUpperCase();
  it("an uppercase-stored rule / recusal still blocks a lowercase candidate, and vice versa", () => {
    const cs = [cand(O.sharma, { currentWorkload: 1 }), cand(O.verma, { currentWorkload: 2 })];
    const ex: Exclusions = { conflictRules: [{ officerId: UP(O.sharma), subjectKind: "party", subjectRef: UP(PARTY_RAMESH), reason: "x" }], recusedOfficerIds: [], defaultWorkloadLimit: null };
    expect(sel("workload_balancing", cs, { f: facts({ partyIds: [PARTY_RAMESH] }), ex }).chosenOfficerId).toBe(O.verma);
    const ex2: Exclusions = { ...noEx, recusedOfficerIds: [UP(O.sharma)] };
    expect(sel("workload_balancing", cs, { ex: ex2 }).chosenOfficerId).toBe(O.verma);
    const csUp = [cand(UP(O.sharma), { currentWorkload: 1 }), cand(UP(O.verma), { currentWorkload: 2 })];
    expect(sel("workload_balancing", csUp, { ex: { ...noEx, recusedOfficerIds: [O.sharma] } }).chosenOfficerId).toBe(UP(O.verma));
    expect(explicitBlockReasons(UP(O.sharma), facts({ caseId: UP(CASE) }), { ...noEx, conflictRules: [{ officerId: O.sharma, subjectKind: "case", subjectRef: CASE, reason: "x" }], recusedOfficerIds: [O.sharma] }))
      .toEqual(["CONFLICT_OF_INTEREST", "RECUSED_FROM_CASE"]);
  });
  it("a manual pick in a different case is still validated against the blocks", () => {
    const ex: Exclusions = { ...noEx, recusedOfficerIds: [UP(O.verma)] };
    expect(() => sel("manual_with_approval", [cand(O.verma)], { manual: UP(O.verma), ex })).toThrow(/excluded/);
  });
});

describe("chain linkage is checked AS a chain", () => {
  it("seq 1 must link to GENESIS; seq N to the predecessor's hash with contiguous seq", () => {
    expect(verifyChainLink(1, GENESIS, undefined)).toEqual({ chainOk: true, seqOk: true });
    expect(verifyChainLink(1, "a".repeat(64), undefined).chainOk).toBe(false);
    expect(verifyChainLink(2, "h1", { caseSeq: 1, decisionHash: "h1" })).toEqual({ chainOk: true, seqOk: true });
    // a rewritten-and-rehashed predecessor no longer matches this row's prev_hash
    expect(verifyChainLink(2, "h1", { caseSeq: 1, decisionHash: "h1-rewritten" }).chainOk).toBe(false);
    // gap / missing predecessor
    expect(verifyChainLink(3, "h2", undefined)).toEqual({ chainOk: false, seqOk: false });
    expect(verifyChainLink(3, "h2", { caseSeq: 1, decisionHash: "h2" }).seqOk).toBe(false);
  });
});
