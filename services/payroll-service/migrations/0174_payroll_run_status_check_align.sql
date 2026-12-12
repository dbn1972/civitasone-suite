-- 0174_payroll_run_status_check_align.sql
--
-- DEF-51: the payroll run state machine (domain.ts RUN_TRANSITIONS) and the
-- status CHECK disagreed -- the CHECK (payroll_runs_status_check_extended,
-- 0027/0047) allowed 'paid' and 'cancelled', neither reachable through the FSM.
--
-- Resolution:
--  - 'cancelled' is made REACHABLE in code (PATCH /v1/payroll/runs/:id/cancel,
--    draft | failed -> cancelled, payroll admin + reason, audited) and stays
--    allowed here.
--  - 'paid' is DEAD at run level and is removed: payment is confirmed per slip
--    (bank confirmation file / finance.payment.made, possibly in several
--    files for one disbursed run) and the API already reports a disbursed run
--    as "paid". Nothing ever wrote a run-level 'paid'.
--
-- Allowed: draft, processing, computed, approved, disbursed, failed, cancelled.
--
-- Added NOT VALID so deploy never scans or fails on legacy rows: it is enforced
-- for every new or updated row. Nothing in code writes run 'paid', so no row is
-- expected to violate it; once a deployment has confirmed
--   SELECT count(*) FROM payroll.payroll_runs WHERE status = 'paid';  -- 0
-- run: ALTER TABLE payroll.payroll_runs VALIDATE CONSTRAINT payroll_runs_status_check_extended;
--
-- Rollback: re-add the constraint with 'paid' in the list (0027 definition).

SET lock_timeout = '5s';

ALTER TABLE payroll.payroll_runs DROP CONSTRAINT IF EXISTS payroll_runs_status_check_extended;
ALTER TABLE payroll.payroll_runs
  ADD CONSTRAINT payroll_runs_status_check_extended
  CHECK (status IN ('draft', 'processing', 'computed', 'approved', 'disbursed', 'failed', 'cancelled'))
  NOT VALID;
