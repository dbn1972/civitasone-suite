-- revenue-service migration 0026 - BBPS gateway confirmation (DEF-02)
--
-- Rollback (no automatic down-migration):
--   ALTER TABLE bbps.bbps_transactions
--     DROP COLUMN IF EXISTS gateway_ref, DROP COLUMN IF EXISTS confirmed_at;
--
-- DEF-02 (Critical, financial integrity): POST /v1/revenue/bbps/pay-bill used to
-- book a receipt, a DCB collection and a GL-bound event straight from a
-- caller-typed bbpsTxnId. Pay-bill now only INITIATES a payment: it records a
-- `pending` request row (request_type = 'pay') and books nothing. The receipt /
-- DCB entry / revenue.receipt.captured are written ONLY when the BBPS gateway's
-- signature-verified callback (POST /v1/revenue/bbps/callback) confirms the
-- payment, which sets status = 'success', gateway_ref and confirmed_at.
--
--   gateway_ref   the gateway's own transaction reference from the verified callback
--   confirmed_at  when the verified callback was accepted
--
-- Additive + idempotent. ADD COLUMN preserves existing grants.

SET lock_timeout = '5s';

ALTER TABLE bbps.bbps_transactions
  ADD COLUMN IF NOT EXISTS gateway_ref  varchar(64),
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
