-- 0195_payment_bill_unique_partial.sql
-- D-F12 (money integrity). Additive/idempotent.
--
-- 0054 made UNIQUE (tenant_id, bill_id) unconditional, so a failed/cancelled payment row (e.g. an eOffice-rejected payment
-- that payment-reversal.ts undoes, putting the bill back to "passed") kept blocking any new payment for that bill FOREVER:
-- the bill was stuck at "passed" and un-repayable.
--
-- Replace it with a PARTIAL unique index: at most ONE live (non-failed, non-cancelled) payment per bill. An initiated /
-- pending / pending_approval / released payment still blocks a duplicate (D-F8 / #2728 relies on this: the losing racer of a
-- concurrent double release gets a 23505 on THIS index name, which the payment consumer dead-letters as non-retryable), but a
-- failed or cancelled row (kept for audit) no longer does.
-- The index keeps the constraint name so the consumer's constraint-name match is unchanged.
ALTER TABLE payments.finance_payments DROP CONSTRAINT IF EXISTS uq_finance_payments_tenant_bill;
CREATE UNIQUE INDEX IF NOT EXISTS uq_finance_payments_tenant_bill
  ON payments.finance_payments (tenant_id, bill_id)
  WHERE status NOT IN ('failed', 'cancelled');
