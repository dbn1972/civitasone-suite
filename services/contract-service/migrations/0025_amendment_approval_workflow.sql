-- 0025_amendment_approval_workflow.sql
-- DEF-36: amendments were applied at once, self-approved (approved_by = the requester). An amendment is
-- now a two-step maker/checker record: the request inserts a row with status = pending (contract
-- untouched); a DISTINCT approver holding the approval-matrix level for the cumulative value applies it.
-- Existing rows were applied at request time, so they backfill to status = approved (column default).
-- Idempotent. Rollback: ALTER TABLE contracts.contract_amendments
--   DROP CONSTRAINT IF EXISTS contract_amendments_status_check, DROP COLUMN IF EXISTS status;
-- Affected services: contract-service

SET lock_timeout = '5s';

ALTER TABLE contracts.contract_amendments
  ADD COLUMN IF NOT EXISTS status varchar(16) NOT NULL DEFAULT 'approved';

ALTER TABLE contracts.contract_amendments DROP CONSTRAINT IF EXISTS contract_amendments_status_check;
ALTER TABLE contracts.contract_amendments
  ADD CONSTRAINT contract_amendments_status_check CHECK (status IN ('pending', 'approved', 'rejected'));

-- At most one open (pending) amendment per contract: the cumulative cap is computed against a
-- settled base, so concurrent pending requests cannot jointly slip under a threshold.
CREATE UNIQUE INDEX IF NOT EXISTS uq_contract_amendments_one_pending
  ON contracts.contract_amendments (contract_id) WHERE status = 'pending';
