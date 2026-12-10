-- revenue-service migration 0027 - receipt number uniqueness (MUN-09)
--
-- Rollback: DROP INDEX IF EXISTS collection.uq_receipts_tenant_receipt_no;
--
-- Captured receipts used to be written with receipt_no NULL. The consumers now
-- allocate RCT-{FY}-{SEQ:8} per tenant per financial year under an advisory
-- lock; this partial unique index is the race backstop. Partial (receipt_no IS
-- NOT NULL) so pre-existing NULL rows are untouched. Existing rows are NOT
-- backfilled (documented follow-up).

SET lock_timeout = '5s';

CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_tenant_receipt_no
  ON collection.receipts (tenant_id, receipt_no)
  WHERE receipt_no IS NOT NULL;
