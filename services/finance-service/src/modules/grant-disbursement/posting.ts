import type { JournalLine } from "../gl/schema.js";
import { grantDisbursedExpenseCode, grantDisbursementBankCode } from "./heads.js";

export type GrantPaidPayload = {
  disbursementId?: unknown; payrollRunId?: unknown; amountMinor?: unknown; outcome?: unknown; fundId?: unknown; schemeId?: unknown; pfmsTxnId?: unknown;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True only for a successful GRANT release (finance.payment.made also carries payroll and vendor payments, which post elsewhere). */
export function isGrantRelease(p: GrantPaidPayload): boolean {
  return typeof p.disbursementId === "string" && p.disbursementId.length > 0 && !p.payrollRunId && p.outcome === "success";
}

export function parseGrantRelease(p: GrantPaidPayload): { disbursementId: string; amount: bigint; fundId: string | null } | null {
  const id = typeof p.disbursementId === "string" ? p.disbursementId.trim() : "";
  const raw = typeof p.amountMinor === "number" ? String(p.amountMinor) : p.amountMinor;
  if (!id || typeof raw !== "string" || !/^[0-9]+$/.test(raw)) return null;
  const amount = BigInt(raw);
  if (amount <= 0n) return null;
  const fundId = typeof p.fundId === "string" && UUID_RE.test(p.fundId) ? p.fundId : null;
  return { disbursementId: id, amount, fundId };
}

/** Dr Grants-in-Aid Disbursed (expense) / Cr Bank. fundId is stamped on BOTH lines only when supplied (caller decides). */
export function grantReleaseLines(amount: bigint, narration: string, fundId: string | null): JournalLine[] {
  const tag = fundId ? { fundId } : {};
  return [
    { accountCode: grantDisbursedExpenseCode(), debitMinor: amount, creditMinor: 0n, narration, ...tag },
    { accountCode: grantDisbursementBankCode(), debitMinor: 0n, creditMinor: amount, narration, ...tag },
  ];
}
