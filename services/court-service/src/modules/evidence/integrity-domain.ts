/**
 * evidence integrity — PURE domain (§22 / §40 / §41 / §54). No I/O: every function is
 * deterministic and unit-testable. Covers:
 *   - the tamper-evident chain of custody (append + verify),
 *   - the legal-hold gate (blocks disposal / original supersession),
 *   - the confidentiality / sealing access decision,
 *   - evidence-version and classification transitions,
 *   - the objection state machine (decider != raiser).
 */
import { createHash } from "node:crypto";

// ─── Chain of custody ───────────────────────────────────────────────────────────

export const CUSTODY_ACTIONS = [
  "submitted", "received", "transferred", "accessed", "admitted", "rejected", "marked",
  "sealed", "unsealed", "classified", "amended", "dsc_invalidated", "redacted", "released", "disposed", "dsc_signed",
  "hold_placed", "hold_released", "objection_raised", "objection_ruled",
] as const;
export type CustodyAction = typeof CUSTODY_ACTIONS[number];

/** Actions a user may record by hand via the custody endpoint; the rest are system-emitted. */
export const MANUAL_CUSTODY_ACTIONS = ["received", "accessed", "released"] as const;

/** prev_hash of the first (genesis) entry of every custody chain. */
export const GENESIS_HASH = "0".repeat(64);

export interface CustodyInput {
  tenantId: string;
  evidenceId: string;
  seq: number;
  action: CustodyAction;
  actor: string;
  fromHolder: string | null;
  toHolder: string | null;
  note: string | null;
  occurredAt: Date;
}
export interface CustodyEntry extends CustodyInput {
  prevHash: string;
  entryHash: string;
}

/**
 * The canonical bytes an entry hash covers — same "stable labelled lines" technique as
 * order-issuance `canonicalOrderContent` (dsc-verify.ts), so the SAME entry always yields
 * the SAME content and any field edit changes the hash.
 */
export function canonicalCustodyContent(e: CustodyInput, prevHash: string): string {
  return [
    `court-evidence-custody:${e.evidenceId}`,
    `tenant:${e.tenantId}`,
    `seq:${e.seq}`,
    `action:${e.action}`,
    `actor:${e.actor}`,
    `from:${e.fromHolder ?? ""}`,
    `to:${e.toHolder ?? ""}`,
    `note:${e.note ?? ""}`,
    `at:${e.occurredAt.toISOString()}`,
    `prev:${prevHash}`,
  ].join("\n");
}

export function computeEntryHash(e: CustodyInput, prevHash: string): string {
  return createHash("sha256").update(canonicalCustodyContent(e, prevHash)).digest("hex");
}

/** Append: derive the next entry from the current chain head (undefined => genesis). */
export function appendCustody(
  head: Pick<CustodyEntry, "seq" | "entryHash"> | undefined,
  input: Omit<CustodyInput, "seq">,
): CustodyEntry {
  const seq = (head?.seq ?? 0) + 1;
  const prevHash = head?.entryHash ?? GENESIS_HASH;
  const full: CustodyInput = { ...input, seq };
  return { ...full, prevHash, entryHash: computeEntryHash(full, prevHash) };
}

export type ChainVerdict =
  | { valid: true; length: number; headHash: string }
  | { valid: false; length: number; brokenAtSeq: number; reason: "SEQ_GAP" | "PREV_HASH_MISMATCH" | "ENTRY_HASH_MISMATCH" };

/** Verify a chain: contiguous seq from 1, prev-hash linkage, and each recomputed entry hash. */
export function verifyCustodyChain(entries: readonly CustodyEntry[]): ChainVerdict {
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  let prev = GENESIS_HASH;
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i]!;
    if (e.seq !== i + 1) return { valid: false, length: sorted.length, brokenAtSeq: e.seq, reason: "SEQ_GAP" };
    if (e.prevHash !== prev) return { valid: false, length: sorted.length, brokenAtSeq: e.seq, reason: "PREV_HASH_MISMATCH" };
    if (computeEntryHash(e, e.prevHash) !== e.entryHash) {
      return { valid: false, length: sorted.length, brokenAtSeq: e.seq, reason: "ENTRY_HASH_MISMATCH" };
    }
    prev = e.entryHash;
  }
  return { valid: true, length: sorted.length, headHash: prev };
}

// ─── Legal hold gate (§54) ──────────────────────────────────────────────────────

export interface HoldLike { id: string; evidenceId: string | null; status: string }

/** Operations an active hold refuses. Redaction that merely ADDS a version is allowed;
 *  making it supersede the original, and disposal, are not. */
export type HoldGatedOp = "dispose" | "supersede_original";

export class LegalHoldError extends Error {
  readonly code = "EVIDENCE_LEGAL_HOLD";
  constructor(readonly op: HoldGatedOp, readonly holdIds: string[]) {
    super(`EVIDENCE_LEGAL_HOLD: '${op}' refused — ${holdIds.length} active legal hold(s) apply`);
    this.name = "LegalHoldError";
  }
}

/** Holds applying to an item: its own active holds plus active case-level holds (evidenceId null). */
export function activeHoldsFor(holds: readonly HoldLike[], evidenceId: string): HoldLike[] {
  return holds.filter((h) => h.status === "active" && (h.evidenceId === null || h.evidenceId === evidenceId));
}

/** Throws LegalHoldError when an active hold blocks `op` on this evidence. */
export function assertNoActiveHold(op: HoldGatedOp, evidenceId: string, holds: readonly HoldLike[]): void {
  const active = activeHoldsFor(holds, evidenceId);
  if (active.length > 0) throw new LegalHoldError(op, active.map((h) => h.id));
}

export function assertHoldReleasable(status: string): void {
  if (status !== "active") throw new Error(`INVALID_HOLD_TRANSITION: hold is '${status}', only an active hold can be released`);
}

// ─── Confidentiality / sealing ─────────────────────────────────────────────────

export const CLASSIFICATIONS = ["public", "restricted", "confidential", "sealed"] as const;
export type Classification = typeof CLASSIFICATIONS[number];

export const BENCH_ROLES: readonly string[] = ["judge", "super_admin"];
const STAFF_ROLES = ["judge", "court_admin", "registrar", "court_clerk", "super_admin"];
const CONFIDENTIAL_FULL_ROLES = ["judge", "court_admin", "registrar", "super_admin"];

export interface AccessSubject { roles: readonly string[]; actorId: string }
export interface AccessTarget {
  classification: string | null | undefined;
  submittedBy: string | null | undefined;
  hasRedactedVersion: boolean;
}
export type AccessDecision =
  | { allowed: true; view: "full" | "redacted" }
  | { allowed: false; view: "none"; reason: string };

const hasAny = (roles: readonly string[], set: readonly string[]) => roles.some((r) => set.includes(r));

/**
 * Who may view an item (§40). Unclassified/`public` keeps today's behaviour (every evidence-read
 * role). `restricted`: court staff, plus an advocate who submitted the item. `confidential`: bench,
 * registry and admin, plus the submitter; other staff see the redacted version when one exists.
 * `sealed`: bench only (judge / super_admin).
 */
export function decideAccess(who: AccessSubject, item: AccessTarget): AccessDecision {
  const cls = (item.classification ?? "public") as Classification;
  const isSubmitter = !!item.submittedBy && item.submittedBy === who.actorId;
  const deny = (reason: string): AccessDecision => ({ allowed: false, view: "none", reason });
  switch (cls) {
    case "public":
      return { allowed: true, view: "full" };
    case "restricted":
      return hasAny(who.roles, STAFF_ROLES) || isSubmitter ? { allowed: true, view: "full" } : deny("RESTRICTED");
    case "confidential":
      if (hasAny(who.roles, CONFIDENTIAL_FULL_ROLES) || isSubmitter) return { allowed: true, view: "full" };
      if (hasAny(who.roles, STAFF_ROLES) && item.hasRedactedVersion) return { allowed: true, view: "redacted" };
      return deny("CONFIDENTIAL");
    case "sealed":
      return hasAny(who.roles, BENCH_ROLES) ? { allowed: true, view: "full" } : deny("SEALED");
    default:
      return deny("UNKNOWN_CLASSIFICATION");
  }
}

/** seal/unseal/classify transitions. sealed -> only via unseal (restores the prior class). */
const CLASS_RANK: Record<string, number> = { public: 0, restricted: 1, confidential: 2, sealed: 3 };
/** True when `target` is LESS restrictive than `current`. Unknown values are treated as a downgrade (fail closed). */
export function isDowngrade(current: string, target: string): boolean {
  const c = CLASS_RANK[current]; const t = CLASS_RANK[target];
  if (c === undefined || t === undefined) return true;
  return t < c;
}
/** Downgrades need the same authority as unseal (bench); upgrades keep the seal-role authority. */
export function canChangeClassification(roles: readonly string[], current: string, target: string): boolean {
  return !isDowngrade(current, target) || roles.some((r) => BENCH_ROLES.includes(r));
}

export function assertClassificationChange(current: string, target: Classification): void {
  if (current === target) throw new Error(`INVALID_CLASSIFICATION_CHANGE: already '${target}'`);
  if (current === "sealed") throw new Error("INVALID_CLASSIFICATION_CHANGE: a sealed item must be unsealed before reclassification");
  if (target === "sealed") throw new Error("INVALID_CLASSIFICATION_CHANGE: use the seal action to seal an item");
}
export function assertSealable(current: string): void {
  if (current === "sealed") throw new Error("INVALID_CLASSIFICATION_CHANGE: item is already sealed");
}
export function assertUnsealable(current: string): void {
  if (current !== "sealed") throw new Error("INVALID_CLASSIFICATION_CHANGE: item is not sealed");
}
/** Class to restore on unseal: what it was before sealing, else 'restricted' (never silently public). */
export function unsealTarget(preSeal: string | null | undefined): Classification {
  return preSeal && preSeal !== "sealed" && (CLASSIFICATIONS as readonly string[]).includes(preSeal)
    ? (preSeal as Classification) : "restricted";
}

// ─── Versions ──────────────────────────────────────────────────────────────────

export const VERSION_KINDS = ["original", "amended", "redacted"] as const;
export type VersionKind = typeof VERSION_KINDS[number];

/** Only `amended` / `redacted` can be appended; version 1 is the original. */
export function assertAppendableKind(kind: string): asserts kind is "amended" | "redacted" {
  if (kind !== "amended" && kind !== "redacted") {
    throw new Error(`INVALID_VERSION_KIND: '${kind}' cannot be appended (only amended | redacted)`);
  }
}
export function nextVersionNo(existing: readonly { versionNo: number }[]): number {
  return existing.reduce((m, v) => Math.max(m, v.versionNo), 0) + 1;
}

// ─── Objections ────────────────────────────────────────────────────────────────

export const OBJECTION_STATUSES = ["raised", "sustained", "overruled"] as const;
export type ObjectionStatus = typeof OBJECTION_STATUSES[number];
const OBJ_TRANSITIONS: Record<ObjectionStatus, ObjectionStatus[]> = {
  raised: ["sustained", "overruled"], sustained: [], overruled: [],
};
export function canObjectionTransition(from: ObjectionStatus, to: ObjectionStatus): boolean {
  return OBJ_TRANSITIONS[from]?.includes(to) ?? false;
}
export function assertObjectionTransition(from: string, to: ObjectionStatus): void {
  if (!canObjectionTransition(from as ObjectionStatus, to)) {
    throw new Error(`INVALID_OBJECTION_TRANSITION: cannot move objection from '${from}' to '${to}'`);
  }
}
/** Maker-checker: the ruling judge must not be the person who raised the objection. */
export function assertDeciderNotRaiser(raisedBy: string, decider: string): void {
  if (raisedBy === decider) {
    throw new Error("MAKER_CHECKER_VIOLATION: the decider of an objection must differ from its raiser");
  }
}

// ─── Disposal / mutation freeze ────────────────────────────────────────────────

export function assertNotDisposed(disposedAt: Date | string | null | undefined): void {
  if (disposedAt) throw new Error("EVIDENCE_DISPOSED: this evidence has been disposed and can no longer be changed");
}
