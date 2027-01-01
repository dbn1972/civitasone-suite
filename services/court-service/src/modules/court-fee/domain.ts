/**
 * court-fee pure domain (§31 Court Fee Management; §12 filing fee, §13.1 scrutiny fee check,
 * §30 copy fee, §47 externalised rules).
 *
 * Deterministic, I/O-free and LLM-free. ALL MONEY IS BigInt PAISE (spec §31): no `number`
 * ever carries an amount, no division produces a float — the only division (ad-valorem) is
 * exact BigInt arithmetic rounded UP (the court never under-collects by a fractional paisa).
 * Nothing about fees is hardcoded (§47): fee heads, rates and effective dates are DATA in the
 * `court_fee_schedule` master; this module only resolves and evaluates them.
 */
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = ISO_RE.exec(v);
  if (!m) return false;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  if (y < 1900 || y > 9999) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** IST calendar date (YYYY-MM-DD) of an instant — fees are assessed on the court's local date. */
export function istDateOf(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

// ─── Money (BigInt paise) ───────────────────────────────────────────────────────

/** Largest value a Postgres BIGINT holds. */
export const MAX_PAISE = 9_223_372_036_854_775_807n;
const DIGITS_RE = /^\d{1,19}$/;

/**
 * Parse an amount to non-negative integer PAISE. Accepts a BigInt, a non-negative SAFE integer
 * number, or a canonical decimal-digit string. Rejects floats, negatives, exponent/decimal
 * strings and anything above BIGINT max — a malformed amount is a poison message / 400.
 */
export function parsePaise(v: unknown): bigint {
  let out: bigint;
  if (typeof v === "bigint") out = v;
  else if (typeof v === "number" && Number.isSafeInteger(v)) out = BigInt(v);
  else if (typeof v === "string" && DIGITS_RE.test(v.trim())) out = BigInt(v.trim());
  else throw new Error(`FEE_INVALID: amount must be a non-negative integer paise value, got ${JSON.stringify(v)}`);
  if (out < 0n || out > MAX_PAISE) throw new Error(`FEE_INVALID: amount out of range: ${String(v)}`);
  return out;
}

/** Ceiling division of non-negative BigInts (exact; no float). */
export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error("FEE_INVALID: division by non-positive");
  return (a + b - 1n) / b;
}

/** Ad-valorem fee: ceil(claimValue × rateBps / 10 000), pure BigInt. */
export function adValoremMinor(claimValueMinor: bigint, rateBps: number): bigint {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10_000) throw new Error("FEE_INVALID: rateBps must be an integer 0..10000");
  return ceilDiv(claimValueMinor * BigInt(rateBps), 10_000n);
}

/** Render paise as a human "₹ 1,234.05" string (display only — never parsed back). */
export function formatRupees(minor: bigint): string {
  const neg = minor < 0n; const abs = neg ? -minor : minor;
  const rupees = abs / 100n; const paise = abs % 100n;
  return `${neg ? "-" : ""}₹${rupees.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${paise.toString().padStart(2, "0")}`;
}

/** Recursively convert every BigInt to its decimal string (BigInt is not JSON-serialisable). */
export function bigintsToStrings<T>(v: T): unknown {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Date) return v;
  if (Array.isArray(v)) return v.map((x) => bigintsToStrings(x));
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, bigintsToStrings(x)]));
  }
  return v;
}

// ─── Fee schedule model ─────────────────────────────────────────────────────────

export const FEE_TYPES = ["filing", "appeal", "copy", "process", "inspection", "penalty", "cost"] as const;
export type FeeType = typeof FEE_TYPES[number];
export const CALC_METHODS = ["flat", "per_unit", "ad_valorem"] as const;
export type CalcMethod = typeof CALC_METHODS[number];

export type FeeScheduleLike = {
  id: string; feeType: string; caseType: string | null; courtId: string | null; action: string | null;
  label: string; calcMethod: string;
  baseMinor: bigint; unitMinor: bigint; rateBps: number; minMinor: bigint; maxMinor: bigint | null;
  effectiveFrom: string; effectiveTo: string | null; active: boolean;
};

export type FeeContext = { feeType: string; caseType: string | null; courtId: string | null; action: string | null; asOf: string };

/** Schedule is in force on `asOf` (active + inside its effective window). */
export function isEffective(s: Pick<FeeScheduleLike, "active" | "effectiveFrom" | "effectiveTo">, asOf: string): boolean {
  return s.active && s.effectiveFrom <= asOf && (s.effectiveTo === null || s.effectiveTo >= asOf);
}

/** Does a NULL-wildcard dimension accept the context value? */
const dimMatches = (row: string | null, ctx: string | null): boolean => row === null || row === ctx;

/**
 * Resolve the applicable schedule (§47): same fee_type; every non-NULL dimension must equal the
 * context; most-specific wins (court 4 > case_type 2 > action 1), then the latest effective_from,
 * then id (stable). Returns null when nothing applies.
 */
export function pickSchedule<S extends FeeScheduleLike>(rows: readonly S[], ctx: FeeContext): S | null {
  let best: { s: S; score: number } | null = null;
  for (const s of rows) {
    if (s.feeType !== ctx.feeType || !isEffective(s, ctx.asOf)) continue;
    if (!dimMatches(s.caseType, ctx.caseType) || !dimMatches(s.courtId, ctx.courtId) || !dimMatches(s.action, ctx.action)) continue;
    const score = (s.courtId ? 4 : 0) + (s.caseType ? 2 : 0) + (s.action ? 1 : 0);
    if (
      !best || score > best.score ||
      (score === best.score && (s.effectiveFrom > best.s.effectiveFrom || (s.effectiveFrom === best.s.effectiveFrom && s.id < best.s.id)))
    ) best = { s, score };
  }
  return best?.s ?? null;
}

export type FeeLine = { code: string; label: string; amountMinor: bigint };
export type FeeBreakdown = {
  scheduleId: string; feeType: string; calcMethod: string; quantity: number; claimValueMinor: bigint | null;
  lines: FeeLine[]; subtotalMinor: bigint; adjustedBy: "min" | "max" | null; totalMinor: bigint;
};

/** Evaluate one schedule to a fee breakdown (paise). */
export function computeFee(
  s: FeeScheduleLike, input: { quantity?: number; claimValueMinor?: bigint | null },
): FeeBreakdown {
  const quantity = input.quantity ?? 1;
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error("FEE_INVALID: quantity must be an integer >= 1");
  const claim = input.claimValueMinor ?? null;
  const lines: FeeLine[] = [];
  if (s.calcMethod === "flat") {
    lines.push({ code: "base", label: s.label, amountMinor: s.baseMinor });
  } else if (s.calcMethod === "per_unit") {
    if (s.baseMinor > 0n) lines.push({ code: "base", label: `${s.label} (fixed)`, amountMinor: s.baseMinor });
    lines.push({ code: "per_unit", label: `${s.label} × ${quantity}`, amountMinor: s.unitMinor * BigInt(quantity) });
  } else if (s.calcMethod === "ad_valorem") {
    if (claim === null) throw new Error("FEE_INVALID: claimValueMinor is required for an ad-valorem fee");
    if (s.baseMinor > 0n) lines.push({ code: "base", label: `${s.label} (fixed)`, amountMinor: s.baseMinor });
    lines.push({ code: "ad_valorem", label: `${s.label} @ ${s.rateBps} bps of claim value`, amountMinor: adValoremMinor(claim, s.rateBps) });
  } else {
    throw new Error(`FEE_INVALID: unknown calc method '${s.calcMethod}'`);
  }
  const subtotal = lines.reduce((a, l) => a + l.amountMinor, 0n);
  // Every stored total must fit a BIGINT; otherwise the consumer INSERT would fail with an
  // un-retryable "bigint out of range" and wedge the worker. Refuse here (422) instead.
  if (lines.some((l) => l.amountMinor > MAX_PAISE) || subtotal > MAX_PAISE) throw new Error("FEE_INVALID: computed fee exceeds the maximum representable amount");
  let total = subtotal; let adjustedBy: "min" | "max" | null = null;
  if (total < s.minMinor) { total = s.minMinor; adjustedBy = "min"; }
  if (s.maxMinor !== null && total > s.maxMinor) { total = s.maxMinor; adjustedBy = "max"; }
  return {
    scheduleId: s.id, feeType: s.feeType, calcMethod: s.calcMethod, quantity, claimValueMinor: claim,
    lines, subtotalMinor: subtotal, adjustedBy, totalMinor: total,
  };
}

/** Two effective windows overlap (inclusive; open-ended effective_to = +infinity). */
export function windowsOverlap(aFrom: string, aTo: string | null, bFrom: string, bTo: string | null): boolean {
  return aFrom <= (bTo ?? "9999-12-31") && bFrom <= (aTo ?? "9999-12-31");
}

/** Same resolution scope (NULL-aware equality on every dimension). */
export function sameScope(
  a: Pick<FeeScheduleLike, "feeType" | "caseType" | "courtId" | "action">,
  b: Pick<FeeScheduleLike, "feeType" | "caseType" | "courtId" | "action">,
): boolean {
  return a.feeType === b.feeType && a.caseType === b.caseType && a.courtId === b.courtId && a.action === b.action;
}

/** Validate a schedule's shape independent of storage. Throws FEE_INVALID. */
export function assertScheduleShape(s: Pick<FeeScheduleLike, "calcMethod" | "baseMinor" | "unitMinor" | "rateBps" | "minMinor" | "maxMinor" | "effectiveFrom" | "effectiveTo">): void {
  if (!(CALC_METHODS as readonly string[]).includes(s.calcMethod)) throw new Error(`FEE_INVALID: unknown calc method '${s.calcMethod}'`);
  if (!isValidIsoDate(s.effectiveFrom) || (s.effectiveTo !== null && !isValidIsoDate(s.effectiveTo))) throw new Error("FEE_INVALID: effective dates must be real YYYY-MM-DD dates");
  if (s.effectiveTo !== null && s.effectiveTo < s.effectiveFrom) throw new Error("FEE_INVALID: effectiveTo must not precede effectiveFrom");
  if (s.maxMinor !== null && s.maxMinor < s.minMinor) throw new Error("FEE_INVALID: maxMinor must not be below minMinor");
  if (s.calcMethod === "per_unit" && s.unitMinor <= 0n) throw new Error("FEE_INVALID: a per_unit schedule needs unitMinor > 0");
  if (s.calcMethod === "ad_valorem" && s.rateBps <= 0) throw new Error("FEE_INVALID: an ad_valorem schedule needs rateBps > 0");
}

// ─── Assessment status + adjustments ────────────────────────────────────────────

export const ASSESSMENT_STATUSES = ["assessed", "partially_paid", "paid", "exempted", "waived", "refunded"] as const;
export type AssessmentStatus = typeof ASSESSMENT_STATUSES[number];

export type Money = {
  grossMinor: bigint; exemptionMinor: bigint; waiverMinor: bigint; paidMinor: bigint; refundedMinor: bigint;
};

export const netOf = (m: Pick<Money, "grossMinor" | "exemptionMinor" | "waiverMinor">): bigint =>
  m.grossMinor - m.exemptionMinor - m.waiverMinor;
/** Money actually held: paid − refunded. */
export const collectedOf = (m: Pick<Money, "paidMinor" | "refundedMinor">): bigint => m.paidMinor - m.refundedMinor;
/** Still to pay: net − collected (never negative). */
export const outstandingOf = (m: Money): bigint => {
  const o = netOf(m) - collectedOf(m);
  return o > 0n ? o : 0n;
};

export function deriveStatus(m: Money): AssessmentStatus {
  const net = netOf(m); const collected = collectedOf(m);
  if (net === 0n) return m.waiverMinor > 0n ? "waived" : m.exemptionMinor > 0n ? "exempted" : "paid";
  if (m.paidMinor > 0n && collected === 0n && m.refundedMinor > 0n) return "refunded";
  if (collected >= net) return "paid";
  if (collected > 0n) return "partially_paid";
  return "assessed";
}

export const ADJUSTMENT_KINDS = ["exemption", "waiver", "refund"] as const;
export type AdjustmentKind = typeof ADJUSTMENT_KINDS[number];

/**
 * Apply an APPROVED exemption/waiver of `amountMinor` (null = the whole outstanding balance).
 * The net may never fall below what is already collected — the court refunds instead.
 */
export function applyReduction(m: Money, kind: "exemption" | "waiver", amountMinor: bigint | null): { money: Money; appliedMinor: bigint } {
  const applied = amountMinor ?? outstandingOf(m);
  if (applied <= 0n) throw new Error("FEE_INVALID: nothing outstanding to reduce");
  if (applied > netOf(m) - collectedOf(m)) {
    throw new Error("FEE_ADJUSTMENT_EXCEEDS: reduction exceeds the outstanding balance (refund the collected excess instead)");
  }
  return {
    appliedMinor: applied,
    money: kind === "exemption"
      ? { ...m, exemptionMinor: m.exemptionMinor + applied }
      : { ...m, waiverMinor: m.waiverMinor + applied },
  };
}

/** Payment may not exceed the outstanding balance (no overpayment). */
export function assertPayable(m: Money, amountMinor: bigint): void {
  if (amountMinor <= 0n) throw new Error("FEE_INVALID: payment amount must be > 0");
  if (amountMinor + m.paidMinor > MAX_PAISE) throw new Error("FEE_INVALID: cumulative payments exceed the maximum representable amount");
  if (outstandingOf(m) === 0n) throw new Error("FEE_NOTHING_DUE: the assessment has no outstanding balance");
  if (amountMinor > outstandingOf(m)) throw new Error("FEE_OVERPAYMENT: payment exceeds the outstanding balance");
}

/** Refund may not exceed what that payment still holds. */
export function assertRefundable(payment: { amountMinor: bigint; refundedMinor: bigint }, amountMinor: bigint): void {
  if (amountMinor <= 0n) throw new Error("FEE_INVALID: refund amount must be > 0");
  if (amountMinor > payment.amountMinor - payment.refundedMinor) {
    throw new Error("FEE_REFUND_EXCEEDS: refund exceeds the unrefunded amount of the payment");
  }
}

/** Maker-checker: the decider of an exemption/waiver/refund must not be its requester. */
export function assertDeciderNotRequester(requestedBy: string, decider: string): void {
  if (requestedBy === decider) throw new Error("MAKER_CHECKER_VIOLATION: the decider of a fee adjustment must differ from its requester");
}

export const ADJ_TRANSITIONS: Record<string, string[]> = { requested: ["approved", "rejected"], approved: [], rejected: [] };
export function assertAdjustmentTransition(from: string, to: string): void {
  if (!(ADJ_TRANSITIONS[from]?.includes(to) ?? false)) {
    throw new Error(`FEE_INVALID_TRANSITION: cannot move adjustment from '${from}' to '${to}'`);
  }
}

// ─── Receipt + reconciliation ───────────────────────────────────────────────────

/** Indian fiscal year label ("2026-27") of an ISO date — Apr..Mar. */
export function fiscalYearOf(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) throw new Error(`FEE_INVALID: bad date '${isoDate}'`);
  const y = Number(isoDate.slice(0, 4)); const m = Number(isoDate.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function formatReceiptNo(fiscalYear: string, seq: number): string {
  return `CF/${fiscalYear}/${String(seq).padStart(6, "0")}`;
}

export const PAYMENT_MODES = ["cash", "online", "challan", "treasury", "dd", "cheque", "upi"] as const;
export type PaymentMode = typeof PAYMENT_MODES[number];

export type ReconciliationStatus = "pending" | "matched" | "mismatched";
/** Statement (treasury/bank) amount vs the amount recorded by the court — exact BigInt equality. */
export function reconcile(paymentAmountMinor: bigint, statementMinor: bigint): ReconciliationStatus {
  return paymentAmountMinor === statementMinor ? "matched" : "mismatched";
}

// ─── Deterministic ids ──────────────────────────────────────────────────────────

const norm = (s: string | null): string => (s ?? "").trim().toLowerCase();

export function deriveScheduleId(tenantId: string, s: { feeType: string; caseType: string | null; courtId: string | null; action: string | null; effectiveFrom: string }): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:fee-schedule:${s.feeType}:${norm(s.caseType)}:${s.courtId ?? "-"}:${norm(s.action)}:${s.effectiveFrom}`);
}
export function deriveAssessmentId(tenantId: string, refType: string, refId: string, feeType: string, action: string | null): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:fee-assess:${refType}:${refId}:${feeType}:${norm(action)}`);
}
export function derivePaymentId(tenantId: string, assessmentId: string, paymentRef: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:fee-pay:${assessmentId}:${paymentRef.trim()}`);
}
export function deriveAdjustmentId(tenantId: string, assessmentId: string, kind: string, paymentId: string | null, key: string): string {
  return deterministicId(COURT_NAMESPACE, `${tenantId}:fee-adj:${assessmentId}:${kind}:${paymentId ?? "-"}:${key}`);
}
