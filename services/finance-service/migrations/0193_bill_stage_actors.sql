-- 0193_bill_stage_actors.sql
-- D-F3 (UAT FIN-08/FIN-09): the bill record named only its lodger (created_by) and its LAST actor (updated_by), so "who
-- passed it, and who released the payment" was not answerable and the SoD checks could only compare against the last actor.
-- payments.finance_bills now keeps one permanent actor + time per stage:
--   section_passed_by/_at   the section officer's pass   (stage section  -> accounts)
--   accounts_passed_by/_at  the accounts officer's pass  (stage accounts -> pay, status -> passed)
--   released_by/_at         the officer who released the payment (status -> paid)
-- All NULL = stage not reached / recorded before this migration. Backfill is best effort and only from facts already stored:
--   * a bill that is 'passed' today was passed by its last actor (updated_by) at its last update;
--   * a bill that is 'paid' was released by the creator of its non-failed payment.
-- (The section-pass actor of an existing bill is not recoverable from the table and stays NULL.)
-- Additive and idempotent.
-- Rollback: ALTER TABLE payments.finance_bills DROP COLUMN IF EXISTS section_passed_by, DROP COLUMN IF EXISTS section_passed_at,
--   DROP COLUMN IF EXISTS accounts_passed_by, DROP COLUMN IF EXISTS accounts_passed_at, DROP COLUMN IF EXISTS released_by,
--   DROP COLUMN IF EXISTS released_at;

SET lock_timeout = '5s';

ALTER TABLE payments.finance_bills ADD COLUMN IF NOT EXISTS section_passed_by  UUID;
ALTER TABLE payments.finance_bills ADD COLUMN IF NOT EXISTS section_passed_at  TIMESTAMPTZ;
ALTER TABLE payments.finance_bills ADD COLUMN IF NOT EXISTS accounts_passed_by UUID;
ALTER TABLE payments.finance_bills ADD COLUMN IF NOT EXISTS accounts_passed_at TIMESTAMPTZ;
ALTER TABLE payments.finance_bills ADD COLUMN IF NOT EXISTS released_by        UUID;
ALTER TABLE payments.finance_bills ADD COLUMN IF NOT EXISTS released_at        TIMESTAMPTZ;

UPDATE payments.finance_bills
   SET accounts_passed_by = updated_by, accounts_passed_at = updated_at
 WHERE status = 'passed' AND stage = 'pay' AND accounts_passed_by IS NULL;

UPDATE payments.finance_bills b
   SET released_by = p.created_by, released_at = p.created_at
  FROM (SELECT DISTINCT ON (bill_id) bill_id, created_by, created_at
          FROM payments.finance_payments
         WHERE status NOT IN ('failed', 'cancelled')
         ORDER BY bill_id, created_at) p
 WHERE b.status = 'paid' AND b.id = p.bill_id AND b.released_by IS NULL;
