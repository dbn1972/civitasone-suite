/**
 * DEF-24 / DEF-25: the pure parts of the refund-payout and municipal-receivable GL postings (no DB, no queue), so the
 * contract tests and unit tests can exercise the exact lines the consumers enqueue.
 */
import type { JournalLine } from "../gl/schema.js";

/** Read at call time so a tenant override applies without a restart. */
export const cashCode = (): string => process.env.FINANCE_REVENUE_CASH_CODE ?? "1100";
/** Contra-revenue head (refunds, write-offs, waivers): an income-side account carrying a debit balance. */
export const contraRevenueCode = (): string => process.env.FINANCE_REVENUE_REFUND_CODE ?? "4090";
export const receivableCode = (): string => process.env.FINANCE_REVENUE_RECEIVABLE_CODE ?? process.env.FINANCE_AR_CONTROL_CODE ?? "1300";
export const incomeCode = (): string => process.env.FINANCE_REVENUE_INCOME_CODE ?? "4001";

/** A positive paise amount from an event field (string or safe integer), or null. */
export function positiveMinor(v: unknown): bigint | null {
  const raw = typeof v === "number" ? String(v) : v;
  if (typeof raw !== "string" || !/^[1-9]\d{0,17}$/.test(raw)) return null;
  return BigInt(raw);
}

export type PayoutPayload = {
  disbursementId?: unknown; amountMinor?: unknown; currency?: unknown; requestNumber?: unknown;
  originalServiceType?: unknown; originalTransactionRef?: unknown; disbursementRef?: unknown; reason?: unknown;
};

/** The validated disbursement id + paise amount of a payout event, or null when it is not postable. */
export function parsePayout(p: PayoutPayload): { disbursementId: string; amount: bigint } | null {
  const id = typeof p.disbursementId === "string" ? p.disbursementId.trim() : "";
  const amount = positiveMinor(p.amountMinor);
  if (!id || amount === null) return null;
  return { disbursementId: id, amount };
}

/** The two lines of a refund payout (Dr contra-revenue / Cr bank) or of its reversal (Dr bank / Cr contra-revenue). */
export function payoutLines(amount: bigint, narration: string, reversal: boolean): JournalLine[] {
  const contra: JournalLine = { accountCode: contraRevenueCode(), debitMinor: reversal ? 0n : amount, creditMinor: reversal ? amount : 0n, narration };
  const bank: JournalLine = { accountCode: cashCode(), debitMinor: reversal ? amount : 0n, creditMinor: reversal ? 0n : amount, narration };
  return reversal ? [bank, contra] : [contra, bank];
}

/** The journal lines of a municipal receivable event (accrual tenants). */
export function receivableLines(kind: "demand" | "write_off" | "waiver", amount: bigint, narration: string): JournalLine[] {
  if (kind === "demand") {
    return [
      { accountCode: receivableCode(), debitMinor: amount, creditMinor: 0n, narration },
      { accountCode: incomeCode(), debitMinor: 0n, creditMinor: amount, narration },
    ];
  }
  return [
    { accountCode: contraRevenueCode(), debitMinor: amount, creditMinor: 0n, narration },
    { accountCode: receivableCode(), debitMinor: 0n, creditMinor: amount, narration },
  ];
}

/**
 * DEF-25: the lines of a revenue receipt. `clearedMinor` is the part that settles receivable finance actually accrued
 * (Cr 1300); the rest is revenue recognised on receipt (Cr income). With nothing accrued this is the original
 * Dr cash / Cr income pair.
 */
export function receiptLines(amount: bigint, clearedMinor: bigint, incomeAccount: string, ref: string): JournalLine[] {
  const cleared = clearedMinor > amount ? amount : clearedMinor < 0n ? 0n : clearedMinor;
  const lines: JournalLine[] = [{ accountCode: cashCode(), debitMinor: amount, creditMinor: 0n, narration: `Revenue receipt ${ref}` }];
  if (cleared > 0n) lines.push({ accountCode: receivableCode(), debitMinor: 0n, creditMinor: cleared, narration: `Receivable cleared ${ref}` });
  if (amount - cleared > 0n) lines.push({ accountCode: incomeAccount, debitMinor: 0n, creditMinor: amount - cleared, narration: `Revenue income ${ref}` });
  return lines;
}
