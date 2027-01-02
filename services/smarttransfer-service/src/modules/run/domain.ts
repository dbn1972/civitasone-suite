/**
 * Reference allocation solver `serial-dictatorship-v1` (deterministic, LLM-free, engine-neutral).
 *
 * The external allocation-solver (D-ST-05/06) is OPEN; the frozen `solve.requested` contract is engine-neutral, so
 * this in-process solver stands in behind the same command. Steps:
 *  1. Draw winners are pre-assigned to their drawn post (capacity permitting; an employee is assigned once).
 *  2. Remaining eligible employees are ordered by sha256(`${seed}:${employeeId}`) — a seeded, replayable order, no
 *     clock / Math.random — and each takes their best-ranked post that still has capacity.
 * Output is canonical (sorted) so `outputHash` is identical on replay with the same inputs.
 */
import { createHash } from "node:crypto";
import { MOVEMENT_POLICY, RULES_VERSION } from "../request/domain.js";

export const SOLVER_VERSION = "serial-dictatorship-v1";
export const MAX_RANK = 10;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Hash of the policy configuration in force (recorded on the run + evidence so a run is replayable against it). */
export const POLICY_PACK_HASH = sha(JSON.stringify({ RULES_VERSION, MOVEMENT_POLICY }));

export interface SolveEntry {
  employeeId: string;
  requestId: string;
  ranking: Array<{ postId: string; rank: number }>;
}
export interface SolveInput {
  seed: number;
  capacity: Record<string, number>;
  entries: SolveEntry[];
  draws: Array<{ postId: string; winners: string[] }>;
}
export interface SolvedAssignment {
  employeeId: string;
  requestId: string;
  postId: string;
  rank: number | null;
  source: "draw" | "solver";
}
export interface SolveOutput {
  assignments: SolvedAssignment[];
  unassigned: string[];
  score: number;
  outputHash: string;
}

/** Canonical hash of the solver inputs (the "snapshot"): order-independent. */
export function snapshotHash(input: SolveInput): string {
  const canon = {
    seed: input.seed,
    capacity: Object.fromEntries(Object.entries(input.capacity).sort(([a], [b]) => (a < b ? -1 : 1))),
    entries: [...input.entries]
      .sort((a, b) => (a.employeeId < b.employeeId ? -1 : 1))
      .map((e) => ({ e: e.employeeId, r: e.requestId, k: [...e.ranking].sort((a, b) => a.rank - b.rank) })),
    draws: [...input.draws].sort((a, b) => (a.postId < b.postId ? -1 : 1)).map((d) => ({ p: d.postId, w: [...d.winners].sort() })),
  };
  return sha(JSON.stringify(canon));
}

export function solve(input: SolveInput): SolveOutput {
  const cap = new Map(Object.entries(input.capacity));
  const byEmp = new Map(input.entries.map((e) => [e.employeeId, e]));
  const assigned = new Map<string, SolvedAssignment>();
  const rankOf = (e: SolveEntry, postId: string): number | null => e.ranking.find((r) => r.postId === postId)?.rank ?? null;

  for (const d of [...input.draws].sort((a, b) => (a.postId < b.postId ? -1 : 1))) {
    for (const w of [...d.winners]) {
      const entry = byEmp.get(w);
      if (!entry || assigned.has(w) || (cap.get(d.postId) ?? 0) <= 0) continue;
      cap.set(d.postId, (cap.get(d.postId) ?? 0) - 1);
      assigned.set(w, { employeeId: w, requestId: entry.requestId, postId: d.postId, rank: rankOf(entry, d.postId), source: "draw" });
    }
  }

  const order = input.entries
    .filter((e) => !assigned.has(e.employeeId))
    .map((e) => ({ e, key: sha(`${input.seed}:${e.employeeId}`) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.e.employeeId < b.e.employeeId ? -1 : 1));
  const unassigned: string[] = [];
  for (const { e } of order) {
    const pick = [...e.ranking].sort((a, b) => a.rank - b.rank).find((r) => (cap.get(r.postId) ?? 0) > 0);
    if (!pick) {
      unassigned.push(e.employeeId);
      continue;
    }
    cap.set(pick.postId, (cap.get(pick.postId) ?? 0) - 1);
    assigned.set(e.employeeId, { employeeId: e.employeeId, requestId: e.requestId, postId: pick.postId, rank: pick.rank, source: "solver" });
  }

  const assignments = [...assigned.values()].sort((a, b) => (a.employeeId < b.employeeId ? -1 : 1));
  const score = assignments.reduce((s, a) => s + (a.rank ? MAX_RANK + 1 - a.rank : 1), 0);
  const outputHash = sha(JSON.stringify(assignments.map((a) => [a.employeeId, a.postId, a.rank, a.source])));
  return { assignments, unassigned: unassigned.sort(), score, outputHash };
}
