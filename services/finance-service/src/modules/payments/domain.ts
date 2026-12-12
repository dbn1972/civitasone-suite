/** Pure payments domain logic. */

export class DomainError extends Error {
  constructor(public code: string, message: string) {
    super(`[${code}] ${message}`);
    this.name = "DomainError";
  }
}

/**
 * GAP-FINANCE-EXPENDITURE-ADVANCES-03 (DPDP): roles that may see the NAME of an
 * individual officer an advance was issued to. The advances list is readable
 * by every finance reader (including procurement_officer), but a personal
 * (employee) advance names a natural person and their outstanding balance;
 * roles outside this set get the name masked. Vendor / other advances name an
 * organisation and are never masked. Product policy value: kept here, in one
 * place, so it can be tightened or widened without touching the route.
 */
export const ADVANCE_OFFICER_NAME_ROLES = ["finance_officer", "finance_admin", "super_admin", "audit_officer"];

/**
 * Segregation of duties beyond maker != checker: the officer who PASSED a bill
 * (the last approver recorded in bill.updatedBy while status is "passed") may
 * not also release its payment.
 */
export function assertPayerNotPasser(billStatus: string, passerId: string | null | undefined, payerId: string): void {
  if (billStatus === "passed" && passerId && payerId && passerId === payerId) {
    throw new DomainError(
      "PAYER_IS_PASSER",
      "the officer who passed a bill may not also release its payment (segregation of duties)",
    );
  }
}

/** Minimal bill shape the SoD helpers need (a BillRow satisfies it). */
export type BillActorFields = {
  status: string;
  createdBy?: string | null;
  updatedBy?: string | null;
  sectionPassedBy?: string | null;
  accountsPassedBy?: string | null;
};

/**
 * D-F3: every officer who passed a bill at any stage. Since migration 0193 the per-stage columns are authoritative; a bill
 * passed before it has none, so while status is "passed" the last actor (updated_by) is treated as its passer, exactly as
 * assertPayerNotPasser always did.
 */
export function passerIds(bill: BillActorFields): string[] {
  const ids = [bill.sectionPassedBy, bill.accountsPassedBy].filter((v): v is string => !!v);
  if (ids.length === 0 && bill.status === "passed" && bill.updatedBy) ids.push(bill.updatedBy);
  return [...new Set(ids)];
}

/** D-F7: true when `viewerId` lodged the bill or passed it at any stage (so may not release it). */
export function isLodgerOrPasser(bill: BillActorFields, viewerId: string): boolean {
  if (!viewerId) return false;
  return bill.createdBy === viewerId || passerIds(bill).includes(viewerId);
}

/** D-F3: the releaser may not have passed the bill at ANY stage (section or accounts), not only the last one. */
export function assertPayerNotAnyPasser(bill: BillActorFields, payerId: string): void {
  if (payerId && passerIds(bill).includes(payerId)) {
    throw new DomainError(
      "PAYER_IS_PASSER",
      "the officer who passed a bill may not also release its payment (segregation of duties)",
    );
  }
}

/**
 * D-F8: a release must pay the bill's FULL net (part-payment is not supported). Checked at the route (422) before the command
 * is published; the consumer repeats it as defence in depth.
 */
export function assertPaymentEqualsNet(paymentMinor: bigint, netMinor: bigint): void {
  if (paymentMinor !== netMinor) {
    throw new DomainError(
      "PAYMENT_AMOUNT_MISMATCH",
      `payment ${paymentMinor} paise does not equal bill net ${netMinor} paise; the full net amount must be paid (part-payment is not supported)`,
    );
  }
}

/**
 * C25 / GAP-FINANCE-EXPENDITURE-ADVANCES-03 (owner-approved 2026-11-26): roles that may see the AMOUNT, SETTLED amount and
 * BALANCE of a personal (employee) advance -- finance_officer / finance_admin (the register's operators; super_admin as the
 * deployment-wide override) and the payroll roles that recover it from salary. Everyone else who can read the register
 * (accounts_officer, audit_officer, procurement_officer) gets the figures withheld (null + balancesMasked) on employee advances only.
 * Vendor / other advances are organisation money and are never masked. audit_officer is NOT in the set: flagged for the owner
 * (an auditor may need amounts; add it here, one line, if Finance wants that).
 */
export const ADVANCE_BALANCE_ROLES = ["finance_officer", "finance_admin", "super_admin", "payroll_admin", "payroll_officer"];

/** How an advance is recovered (C25, migration 0190). */
export const ADVANCE_RECOVERY_MODES = ["salary", "cash", "adjust_against_bill"] as const;
export type AdvanceRecoveryMode = (typeof ADVANCE_RECOVERY_MODES)[number];

type AdvanceMoneyRow = { type: string; amount: string; adjustedAmount: string; balance: string };
export type MaskedAdvanceMoney<T extends AdvanceMoneyRow> = Omit<T, "amount" | "adjustedAmount" | "balance"> & {
  amount: string | null; adjustedAmount: string | null; balance: string | null; balancesMasked?: true;
};

/** Withhold amount / settled / balance of personal advances from roles outside ADVANCE_BALANCE_ROLES. Returns the same array for an entitled role. */
export function maskAdvanceBalances<T extends AdvanceMoneyRow>(rows: T[], roles: readonly string[]): Array<MaskedAdvanceMoney<T>> {
  if (roles.some((r) => ADVANCE_BALANCE_ROLES.includes(r))) return rows as Array<MaskedAdvanceMoney<T>>;
  return rows.map((r) => (r.type === "employee" ? { ...r, amount: null, adjustedAmount: null, balance: null, balancesMasked: true as const } : r));
}

/** "Asha Verma" -> "A*** V***". Blank input becomes "***". */
export function maskPersonName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "***";
  return parts.map((w) => `${Array.from(w)[0]}***`).join(" ");
}

/** Mask the beneficiary of personal (employee) advances for roles not entitled to see it. */
export function maskAdvanceBeneficiaries<T extends { type: string; beneficiary: string; purpose?: string; reason?: string }>(rows: T[], roles: readonly string[]): T[] {
  if (roles.some((r) => ADVANCE_OFFICER_NAME_ROLES.includes(r))) return rows;
  // The free-text purpose and the free-text reason for the advance ("Sanctioned
  // for Asha Verma's tour") can name the person, so both are masked on the same
  // rows as the beneficiary (GAP-FINANCE-EXPENDITURE-ADVANCES-03).
  return rows.map((r) =>
    r.type === "employee"
      ? { ...r, beneficiary: maskPersonName(r.beneficiary), ...(r.purpose ? { purpose: "***" } : {}), ...(r.reason ? { reason: "***" } : {}) }
      : r,
  );
}

/**
 * C4 FIX: Segregation of duties — the approver/payer (checker) must differ
 * from the creator (maker). Enforced on bill approve and payment initiate.
 */
export function assertDistinctMakerChecker(creatorId: string, approverId: string): void {
  if (creatorId && approverId && creatorId === approverId) {
    throw new DomainError(
      "MAKER_CHECKER_VIOLATION",
      "maker and checker must be different actors (self-approval rejected on money path)",
    );
  }
}

/** Longest PO number kept on a bill (the procurement allocator issues short document numbers; this is only a bound). */
export const PO_NUMBER_MAX_LENGTH = 64;

/**
 * GAP-FINANCE-EXPENDITURE-BILLS-06: the human PO number procurement sends with a GRN (`poNo`), cleaned for storage on
 * the bill as a display snapshot. Anything that is not a real value -- absent, not a string, blank, or a producer that
 * stringified a missing id into the literal "undefined" / "null" -- is null, never a fabricated number.
 */
export function normalisePoNumber(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value === "" || value === "undefined" || value === "null") return null;
  return value.slice(0, PO_NUMBER_MAX_LENGTH);
}

export const VENDOR_BILL_NO_MAX_LENGTH = 64;

/**
 * The vendor's own invoice number as stored on the bill: trimmed, inner whitespace collapsed, bounded. A missing /
 * blank / stringified-undefined value is null (never a fabricated number).
 */
export function normaliseVendorBillNo(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.replace(/\s+/g, " ").trim();
  if (value === "" || value === "undefined" || value === "null") return null;
  return value.slice(0, VENDOR_BILL_NO_MAX_LENGTH);
}

/** Comparison key for the per-vendor duplicate check: case-insensitive on the normalised number (same SQL expression as migration 0168). */
export function vendorBillNoKey(normalised: string): string {
  return normalised.toLowerCase();
}

/**
 * Switch for the duplicate refusal (409 DUPLICATE_VENDOR_BILL_NO: same vendor, same vendor bill number, an earlier bill
 * that is not rejected). ON by default (DEF-48); a deployment opts out only with FINANCE_VENDOR_BILL_NO_UNIQUE set to
 * 0 / false / off. Unset, blank or any other value keeps it on.
 */
export function vendorBillNoUniqueEnabled(): boolean {
  return !["0", "false", "off"].includes((process.env.FINANCE_VENDOR_BILL_NO_UNIQUE ?? "").trim().toLowerCase());
}

/** Bill must reference a PO and a GRN for 3-way match. */
export function assertThreeWayMatchPresent(poRef: string | null | undefined, grnRef: string | null | undefined): void {
  if (!poRef || !grnRef) {
    throw new DomainError(
      "THREE_WAY_MATCH_FAILED",
      "bill requires both po_ref and grn_ref for 3-way match"
    );
  }
}

/** Default 3-way-match tolerance (percent). Overridable via env at the gate. */
export const DEFAULT_THREE_WAY_TOLERANCE_PCT = 2;

/**
 * Resolve the 3-way-match tolerance from env.
 *
 * `Number(raw) || undefined` was WRONG on the money path: `FINANCE_THREE_WAY_TOLERANCE_PCT=0`
 * is falsy, so an operator asking for ZERO tolerance silently got the 2% default
 * and overage up to 2% was admitted. Only an unset/blank/non-finite/negative
 * value falls back to the default; 0 is an explicit, valid setting.
 * (Moved from consumer.ts so the bill read-model reports the same verdict the pass gate applies.)
 */
export function resolveThreeWayTolerancePct(fallbackPct: number = DEFAULT_THREE_WAY_TOLERANCE_PCT): number {
  const raw = process.env.FINANCE_THREE_WAY_TOLERANCE_PCT;
  if (raw == null || raw.trim() === "") return fallbackPct;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return fallbackPct;
  return parsed;
}

export type BillThreeWayMatch = "matched" | "unmatched" | "pending" | "na";

/**
 * UAT Phase 2 C7 (recon D15): the 3-way-match state a bill shows, on the list
 * AND the detail. The list hard-coded "na" while the detail said "matched" as
 * soon as both a PO and a GRN ref were present — without checking any amount.
 * Now both read the same verdict the pass gate (assertThreeWayMatch) applies:
 *   - no PO and no GRN ref                       -> "na" (not a procurement bill)
 *   - one ref only, or no PO/GRN amount snapshot -> "pending" (cannot be verified yet)
 *   - amounts present and within tolerance       -> "matched"
 *   - amounts present but they do not reconcile  -> "unmatched"
 */
export function billThreeWayMatchStatus(
  bill: {
    poRef: string | null | undefined;
    grnRef: string | null | undefined;
    poAmountMinor: bigint | string | number | null | undefined;
    grnAmountMinor: bigint | string | number | null | undefined;
    grossMinor: bigint | string | number;
  },
  tolerancePct: number = resolveThreeWayTolerancePct(),
): BillThreeWayMatch {
  if (!bill.poRef && !bill.grnRef) return "na";
  if (!bill.poRef || !bill.grnRef || bill.poAmountMinor == null || bill.grnAmountMinor == null) return "pending";
  try {
    assertThreeWayMatch(bill.poRef, bill.grnRef, {
      poAmountMinor: BigInt(bill.poAmountMinor),
      grnAmountMinor: BigInt(bill.grnAmountMinor),
      invoiceMinor: BigInt(bill.grossMinor),
    }, tolerancePct);
    return "matched";
  } catch (err) {
    if (err instanceof DomainError) return "unmatched";
    throw err;
  }
}

export interface ThreeWayLegs {
  poAmountMinor: bigint;   // authoritative ordered value (from PO)
  grnAmountMinor: bigint;  // authoritative accepted/received value (from GRN)
  invoiceMinor: bigint;    // vendor invoice value being passed (bill gross)
}

/**
 * Overage of `value` above `cap` as a percentage (0 when within/under cap).
 *
 * REPORTING ONLY — do not use for the accept/reject decision. The BigInt
 * division truncates, so the result is quantised down to 0.01% steps and
 * systematically UNDER-reports. Use `exceedsTolerance()` to decide.
 */
function overagePct(value: bigint, cap: bigint): number {
  if (cap <= 0n) return value > 0n ? Number.POSITIVE_INFINITY : 0;
  if (value <= cap) return 0;
  return Number((value - cap) * 10000n / cap) / 100;
}

/**
 * Exact tolerance test on an absolute deviation: is `deviation` more than
 * `tolerancePct` of `cap`? Integer-only — no float, no truncating division.
 *
 *   exceed when deviation / cap > tolerancePct / 100
 *          <=>  deviation * 10000 > cap * (tolerancePct * 100)
 *
 * `tolerancePct` is scaled to basis points so fractional tolerances (2.5%)
 * stay exact. Boundary is EXCLUSIVE: exactly at tolerance is within tolerance.
 *
 * Exported so every money-path tolerance gate shares one implementation rather
 * than re-deriving it through `overagePct()`, which truncates (see below).
 */
export function deviationExceedsTolerance(deviation: bigint, cap: bigint, tolerancePct: number): boolean {
  if (cap <= 0n) return deviation > 0n;
  if (deviation <= 0n) return false;
  const toleranceBps = BigInt(Math.round(tolerancePct * 100)); // percent -> bps
  return deviation * 10000n > cap * toleranceBps;
}

/**
 * Exact tolerance test: is `value` more than `tolerancePct` above `cap`?
 *
 * WHY THIS EXISTS (money-path precision defect, found by mutation testing)
 * ----------------------------------------------------------------------
 * The decision used to be `overagePct(value, cap) > tolerancePct`. That routes a
 * money comparison through a truncating BigInt division and then a float, so the
 * measured overage is quantised DOWN to 0.01%-of-cap steps. The rounding is
 * always toward zero, so the error always favours ADMITTING overage — i.e.
 * paying more than was authorised. Measured examples:
 *
 *   PO Rs 1,000    GRN +Rs 20.01   -> reported 2.00% (true 2.001%) -> admitted at 2%
 *   PO Rs 1 crore  GRN +Rs 999.99  -> reported 0.00% (true 0.010%) -> admitted
 *                                     even at ZERO tolerance
 *
 * The quantum is `cap / 10000` paise, so the larger the PO the more money slips
 * through: Rs 999.99 on a Rs 1 crore order.
 *
 * This compares in exact integer arithmetic instead — no float, no truncation:
 *   reject when (value - cap) / cap > tolerancePct / 100
 *          <=>  (value - cap) * 10000 > cap * (tolerancePct * 100)
 *
 * `tolerancePct` is scaled to basis points so fractional tolerances (e.g. 2.5%)
 * remain exact. The boundary stays EXCLUSIVE: exactly at tolerance is allowed,
 * which is the pre-existing contract.
 */
function exceedsTolerance(value: bigint, cap: bigint, tolerancePct: number): boolean {
  if (cap <= 0n) return value > 0n;
  if (value <= cap) return false;
  return deviationExceedsTolerance(value - cap, cap, tolerancePct);
}

/**
 * R5 — real tri-leg PO↔GRN↔invoice reconciliation. Beyond merely requiring the
 * two reference strings, this enforces that the money reconciles:
 *   - all three legs must be positive (an unpriced PO/GRN cannot be matched),
 *   - the received value (GRN) may not exceed the ordered value (PO) beyond
 *     tolerance — you cannot accept more than was ordered,
 *   - the invoice may not exceed the accepted value (GRN) beyond tolerance —
 *     you pay for what was received, not what was billed,
 *   - the invoice may not exceed the ordered value (PO) beyond tolerance.
 * Under-billing (invoice < GRN) is always allowed (vendor billed less).
 */
export function assertThreeWayMatch(
  poRef: string | null | undefined,
  grnRef: string | null | undefined,
  legs: ThreeWayLegs,
  tolerancePct: number = DEFAULT_THREE_WAY_TOLERANCE_PCT,
): void {
  assertThreeWayMatchPresent(poRef, grnRef);
  const { poAmountMinor, grnAmountMinor, invoiceMinor } = legs;
  if (poAmountMinor <= 0n || grnAmountMinor <= 0n || invoiceMinor <= 0n) {
    throw new DomainError(
      "THREE_WAY_MATCH_FAILED",
      `po/grn/invoice amounts must all be positive to reconcile (po=${poAmountMinor} grn=${grnAmountMinor} invoice=${invoiceMinor})`,
    );
  }
  if (exceedsTolerance(grnAmountMinor, poAmountMinor, tolerancePct)) {
    throw new DomainError(
      "GRN_EXCEEDS_PO",
      `received value ${grnAmountMinor} paise exceeds ordered value ${poAmountMinor} paise by ~${overagePct(grnAmountMinor, poAmountMinor)}%, beyond the ${tolerancePct}% tolerance`,
    );
  }
  if (exceedsTolerance(invoiceMinor, grnAmountMinor, tolerancePct)) {
    throw new DomainError(
      "INVOICE_EXCEEDS_GRN",
      `invoice ${invoiceMinor} paise exceeds accepted/received value ${grnAmountMinor} paise by ~${overagePct(invoiceMinor, grnAmountMinor)}%, beyond the ${tolerancePct}% tolerance`,
    );
  }
  if (exceedsTolerance(invoiceMinor, poAmountMinor, tolerancePct)) {
    throw new DomainError(
      "INVOICE_EXCEEDS_PO",
      `invoice ${invoiceMinor} paise exceeds ordered value ${poAmountMinor} paise by ~${overagePct(invoiceMinor, poAmountMinor)}%, beyond the ${tolerancePct}% tolerance`,
    );
  }
}

/**
 * GAP-FINANCE-PAYMENTS-DETAIL-03: statuses from which a payment may NOT be
 * (re)submitted to eOffice for administrative approval. released/completed/
 * failed/cancelled are terminal; pending_approval already has an eFile open, so
 * a second submission would raise a duplicate file. Before this guard the
 * submit-approval consumer overwrote ANY status -- including `released` -- with
 * `pending_approval`.
 */
export const PAYMENT_SUBMIT_BLOCKED_STATUSES: ReadonlySet<string> = new Set([
  "released", "completed", "failed", "cancelled", "pending_approval",
]);

/** Blocked statuses as an array, for a SQL `status NOT IN (...)` predicate. */
export const PAYMENT_SUBMIT_BLOCKED_LIST: readonly string[] = [...PAYMENT_SUBMIT_BLOCKED_STATUSES];

export function assertPaymentSubmittable(status: string): void {
  if (PAYMENT_SUBMIT_BLOCKED_STATUSES.has(status)) {
    throw new DomainError(
      "PAYMENT_NOT_SUBMITTABLE",
      `payment in status '${status}' cannot be submitted for approval`,
    );
  }
}

const VALID_PAYMENT_MODES = new Set(["NEFT", "RTGS", "IMPS", "DBT", "PFMS", "cheque"]);

export function assertValidPaymentMode(mode: string): void {
  if (!VALID_PAYMENT_MODES.has(mode)) {
    throw new DomainError("INVALID_PAYMENT_MODE", `mode must be one of ${[...VALID_PAYMENT_MODES].join("|")}`);
  }
}

/** Payment can only be initiated once bill is in 'passed' status. */
export function assertBillPassed(status: string): void {
  if (status !== "passed") {
    throw new DomainError("BILL_NOT_PASSED", `payment requires bill.status=passed, got '${status}'`);
  }
}

/**
 * BUG FIX: billReject had no status guard at all — it would flip ANY bill
 * straight to 'rejected' regardless of its current status, including one
 * already 'passed' (GL posted, see billApprove's enqueueSpineJournal) or
 * 'paid' (cash disbursed, payment + cash-book records exist, see
 * paymentInitiate). That left real GL postings and payment records on the
 * books against a bill that now displays as rejected — a genuine
 * audit/compliance inconsistency, not an ordinary reject.
 *
 * A reject is only a legitimate action from a pre-payment status: 'pending'
 * (just created, or mid-approval before the final stage), 'on_hold' /
 * 'under_review' (flagged for review — billCreate sets 'on_hold' on a
 * 3-way-match mismatch), or 'draft'. It is blocked once the bill is
 * 'passed' / 'paid' (see above), or already 'rejected' (no re-rejecting an
 * already-terminal bill). This blocklist mirrors the full status set
 * finance_bills_status_check allows (migrations/0036_check_constraints_
 * status_columns.sql) minus exactly those three terminal/post-payment states.
 */
const BILL_REJECT_BLOCKED_STATUSES = new Set(["passed", "paid", "rejected"]);

export function assertBillRejectable(status: string): void {
  if (BILL_REJECT_BLOCKED_STATUSES.has(status)) {
    throw new DomainError(
      "BILL_NOT_REJECTABLE",
      `bill cannot be rejected from status '${status}' (only a bill that has not yet been passed, paid, or already rejected may be rejected)`,
    );
  }
}

const STAGE_TRANSITIONS: Record<string, string> = {
  section: "accounts",
  accounts: "pay",
};

export function nextStage(current: string): string {
  const next = STAGE_TRANSITIONS[current];
  if (!next) throw new DomainError("STAGE_TERMINAL", `bill is already at final stage '${current}'`);
  return next;
}

/**
 * NEW-001 (FF-06, D-66): the approve path had no status/stage guard, so a
 * rejected bill could be re-animated (probe P3) and a bill already at the final
 * stage 'pay' was retried as a transient DomainError (probe P4). An approval is
 * only legitimate while the bill is 'pending' AND still awaiting a stage
 * decision ('section' or 'accounts'):
 *
 *   - 'pay' is the terminal stage: there is no further approval to apply
 *     (STAGE_TERMINAL).
 *   - any status other than 'pending' ('passed', 'paid', 'rejected',
 *     'on_hold', 'under_review', 'draft') is not approvable right now
 *     (BILL_NOT_APPROVABLE).
 *
 * The route calls this synchronously for an immediate 409; the consumer calls
 * it inside its transaction (converting the DomainError to a NonRetryableError
 * exactly as billReject already does for assertBillRejectable), and the
 * database guarded UPDATE (repo.advanceBillStage) is the authoritative, race-
 * safe control regardless of what this early assert saw.
 */
export function assertBillApprovable(status: string, stage: string): void {
  if (stage === "pay") {
    throw new DomainError(
      "STAGE_TERMINAL",
      `bill is already at final stage 'pay'; there is no further approval stage to apply`,
    );
  }
  if (status !== "pending") {
    throw new DomainError(
      "BILL_NOT_APPROVABLE",
      `bill cannot be approved from status '${status}' (only a bill with status 'pending' awaiting a stage decision may be approved)`,
    );
  }
}
