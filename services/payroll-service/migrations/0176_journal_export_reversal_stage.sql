-- 0176_journal_export_reversal_stage.sql
--
-- UAT: a NACH return that marks a payment returned must reverse the run's settlement
-- (Dr bank / Cr net payable for the returned money). In export-only ledger mode that
-- reversal is stored beside the accrual and disbursement journals as stage 'reversal'.
-- A run can see several returns (one per return file), so the one-journal-per-stage
-- uniqueness becomes one per (stage, voucher_no); accrual / disbursement vouchers are
-- already one per run, so their uniqueness is unchanged.
--
-- Idempotent. Additive in effect: no row changes, a CHECK is widened and a unique
-- index is widened (strictly weaker than the old one).

SET lock_timeout = '5s';

ALTER TABLE payroll.payroll_journal_exports DROP CONSTRAINT IF EXISTS payroll_journal_exports_stage_chk;
ALTER TABLE payroll.payroll_journal_exports
  ADD CONSTRAINT payroll_journal_exports_stage_chk CHECK (stage IN ('accrual', 'disbursement', 'reversal'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_journal_exports_run_stage_voucher
  ON payroll.payroll_journal_exports (tenant_id, run_id, stage, voucher_no);
DROP INDEX IF EXISTS payroll.uq_payroll_journal_exports_run_stage;
