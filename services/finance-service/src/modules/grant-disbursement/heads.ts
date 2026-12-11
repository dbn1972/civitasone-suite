/**
 * PRJ-08: chart codes the grant-disbursement GL posting resolves by code. Dependency-free so standard-heads.ts (the
 * onboarding seed) and the consumer share ONE definition. Env-configurable like every system head, read at call time.
 */
const env = (k: string, d: string): string => { const v = process.env[k]?.trim(); return v ? v : d; };

/** Expense head debited when a grant release is paid out (Dr). */
export const grantDisbursedExpenseCode = (): string => env("FINANCE_GRANT_DISBURSED_EXPENSE_CODE", "5600");
/** Bank head credited when the release leaves the treasury (Cr). Same default as every other payout. */
export const grantDisbursementBankCode = (): string => env("FINANCE_BANK_CODE", "1100");
