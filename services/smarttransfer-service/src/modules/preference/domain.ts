/**
 * Preference + draw domain rules.
 *
 * DRAW ALGORITHM `sha256-ticket-v1` (OWNER DECISION: draw policy — who supplies/witnesses the seed, whether
 * a draw is mandatory for contested posts, tie-break classes). It contains NO randomness: every candidate's
 * ticket is sha256(`${seed}:${postId}:${employeeId}`); the `vacancies` lowest tickets win. Given the same
 * (seed, postId, candidate set, vacancies) the result is byte-identical, so an auditor can re-derive it from
 * the stored row.
 */
import { createHash } from "node:crypto";

export const DRAW_ALGORITHM = "sha256-ticket-v1";
export const MAX_PREFERENCES = 10;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Default seed when the caller supplies none: a pure function of (cycleId, postId) — never the clock or Math.random. */
export function derivedSeed(cycleId: string, postId: string): number {
  return createHash("sha256").update(`draw-seed:${cycleId}:${postId}`).digest().readInt32BE(0);
}

export function ticketOf(seed: number, postId: string, employeeId: string): string {
  return sha(`${seed}:${postId}:${employeeId}`);
}

export function runDraw(
  seed: number,
  postId: string,
  candidates: string[],
  vacancies: number,
): { candidates: string[]; winners: string[]; resultHash: string } {
  const ordered = [...new Set(candidates)].sort();
  const ranked = ordered
    .map((e) => ({ e, t: ticketOf(seed, postId, e) }))
    .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.e < b.e ? -1 : 1));
  const winners = ranked.slice(0, Math.max(0, vacancies)).map((r) => r.e);
  return { candidates: ordered, winners, resultHash: sha(`${DRAW_ALGORITHM}|${seed}|${postId}|${winners.join(",")}`) };
}

/** Ranks must be exactly 1..n (no gaps/duplicates) and posts distinct. */
export function validRanking(items: Array<{ postId: string; rank: number }>): boolean {
  const posts = new Set(items.map((i) => i.postId));
  if (posts.size !== items.length) return false;
  const ranks = items.map((i) => i.rank).sort((a, b) => a - b);
  return ranks.every((r, i) => r === i + 1);
}
