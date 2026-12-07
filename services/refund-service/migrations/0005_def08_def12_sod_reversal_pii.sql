-- Purpose: DEF-08 (separation of duties + reversal) and DEF-12 (applicant PII at rest).
--
--  DEF-12: applicant_name / applicant_phone are now sealed with the shared AES-256-GCM
--          field-encryption envelope (enc:v2:...) before they are published/stored. A
--          sealed value is far longer than varchar(256)/varchar(15), so both columns are
--          widened to text. Rows written before this migration stay plaintext and remain
--          readable (decryptPii passes legacy plaintext through); they are sealed when
--          next written. Masking happens on read (last 4 phone digits / initials only).
--  DEF-08: refund_disbursements records WHO completed a payout (completed_by) so the
--          reconcile and reverse stages can be forced to a different actor, and gains the
--          reversal columns. "reversed" is a new terminal status on both the disbursement
--          and the request (set by the application; the status columns are unconstrained
--          varchar, so no DDL is needed for the value itself).
-- Rollback (loses reversal audit columns; do not run once reversals exist):
--   ALTER TABLE refund.refund_disbursements DROP COLUMN completed_by, DROP COLUMN reversed_at,
--     DROP COLUMN reversed_by, DROP COLUMN reversal_reason;
--   (the text widening is not reverted: sealed values would not fit the old varchar sizes)

SET lock_timeout = '5s';

ALTER TABLE refund.refund_requests
  ALTER COLUMN applicant_name  TYPE text,
  ALTER COLUMN applicant_phone TYPE text;

ALTER TABLE refund.refund_disbursements
  ADD COLUMN IF NOT EXISTS completed_by    uuid,
  ADD COLUMN IF NOT EXISTS reversed_at     timestamptz,
  ADD COLUMN IF NOT EXISTS reversed_by     uuid,
  ADD COLUMN IF NOT EXISTS reversal_reason text;

-- Backfill for payouts completed before this migration: completed_by is NULL, which would leave the
-- completer unbarred from reconciling/reversing. For a not-yet-reconciled completed row, updated_by IS the
-- completer. Already-reconciled rows have updated_by = reconciler, so the completer is unrecoverable; left NULL.
UPDATE refund.refund_disbursements
   SET completed_by = updated_by
 WHERE status = 'completed' AND completed_by IS NULL AND reconciled_at IS NULL;
