-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 0007_fee_payment_confirmation.sql
-- Service:   trade-service - DB civitas_trade
--
-- Purpose:
--   DEF-02 (Critical, financial integrity). POST /applications/:id/fee-payment
--   used to set fee_paid = true from a CLIENT-TYPED transactionId, so a fee could
--   be marked PAID with no money received. The paid transition is now driven ONLY
--   by finance-service's finance.payment.confirmed event (bank-statement match of
--   the fee challan). The typed reference is kept as an unverified CLAIM:
--
--     fee_payment_status  unpaid | pending_confirmation | paid
--     fee_claimed_ref     the reference the user typed (never proof of payment)
--     fee_transaction_id  now set ONLY from a finance confirmation
--
--   Legacy rows with fee_paid = true are backfilled to 'paid' so they keep
--   behaving as before; they were marked on an unverified reference and should
--   be reconciled against finance.treasury challans by the finance owner.
--   Additive + idempotent.
--
-- Rollback (no automatic down-migration):
--   ALTER TABLE trade.trade_applications
--     DROP CONSTRAINT IF EXISTS trade_applications_fee_payment_status_chk,
--     DROP COLUMN IF EXISTS fee_payment_status,
--     DROP COLUMN IF EXISTS fee_claimed_ref;
--
-- Affected services: trade-service only (own database).
-- ═══════════════════════════════════════════════════════════════════════════════

SET lock_timeout = '5s';

ALTER TABLE trade.trade_applications
  ADD COLUMN IF NOT EXISTS fee_payment_status varchar(24) NOT NULL DEFAULT 'unpaid',
  ADD COLUMN IF NOT EXISTS fee_claimed_ref    varchar(128);

UPDATE trade.trade_applications
   SET fee_payment_status = 'paid'
 WHERE fee_paid = true AND fee_payment_status = 'unpaid';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'trade_applications_fee_payment_status_chk'
  ) THEN
    ALTER TABLE trade.trade_applications
      ADD CONSTRAINT trade_applications_fee_payment_status_chk
      CHECK (fee_payment_status IN ('unpaid', 'pending_confirmation', 'paid'));
  END IF;
END $$;
