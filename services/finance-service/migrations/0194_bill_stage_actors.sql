-- 0194_bill_stage_actors.sql   (0193 is taken by PR #2727)
-- D-F3 (UAT FIN-08/FIN-09). Additive and idempotent.
--
-- 1. D-F3: the bill record named only its lodger (created_by) and its LAST actor (updated_by). payments.finance_bills now
--    keeps one permanent actor + time per stage:
--      section_passed_by/_at   the section officer's pass   (stage section  -> accounts)
--      accounts_passed_by/_at  the accounts officer's pass  (stage accounts -> pay, status -> passed)
--      released_by/_at         the officer who released the payment (status -> paid)
--    NULL = stage not reached / recorded before this migration.
--
-- 2. D-F8 (concurrent double release): NO new index is needed -- uq_finance_payments_tenant_bill UNIQUE (tenant_id, bill_id)
--    (migration 0054) already allows only ONE payment row per bill, so two racing release commands cannot both insert; the loser
--    gets a unique violation, which the payment consumer now dead-letters as non-retryable (rolling back its whole tx).
--
-- BACKFILL (best effort, only from facts already stored; section-pass actors of existing bills are not recoverable):
--   * a bill that is 'passed' today was passed by its last actor (updated_by) at its last update;
--   * a bill that is 'paid' was released by the creator of its first non-failed payment.
--   KNOWN MINOR: a legacy passed bill whose payment was later reversed by an eOffice decision carries the decider in
--   updated_by, so it is recorded as the "passer"; the SoD fallback then treats that decider as the passer.
-- RLS: finance_bills / finance_payments are ENABLE+FORCE RLS keyed on app.tenant_id. Like 0192, tenants are enumerated first
--   and each is written under a transaction-local set_config(app.tenant_id, ..., true) (never a session SET, PERF-001).
--   Migrator role: scripts/dev/psql-exec.mjs runs migrate-all as a superuser (CI: the PGUSER bootstrap superuser; installer: the
--   compose superuser), which bypasses RLS, so the backfill runs. scripts/ci/bootstrap-postgres.sh instead applies finance
--   migrations as finance_svc (NOBYPASSRLS): there the tenant list is empty, nothing is backfilled, and this migration says so
--   (RAISE WARNING + a NOTICE with the row counts) rather than no-opping silently. A fresh CI database has no bills to backfill;
--   on an existing database, run it (or the two UPDATEs) as the owner/superuser role.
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

DO $body$
DECLARE
  t uuid;
  tenants uuid[];
  n_pass bigint := 0;
  n_rel bigint := 0;
  c bigint;
BEGIN
  SELECT COALESCE(array_agg(DISTINCT tenant_id), ARRAY[]::uuid[]) INTO tenants FROM payments.finance_bills;
  IF cardinality(tenants) = 0 AND NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE WARNING '0194: role % is NOBYPASSRLS and cannot see finance_bills; stage-actor backfill SKIPPED (re-run as the owner/superuser role)', current_user;
  END IF;

  FOREACH t IN ARRAY tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);

    UPDATE payments.finance_bills
       SET accounts_passed_by = updated_by, accounts_passed_at = updated_at
     WHERE tenant_id = t AND status = 'passed' AND stage = 'pay' AND accounts_passed_by IS NULL;
    GET DIAGNOSTICS c = ROW_COUNT; n_pass := n_pass + c;

    UPDATE payments.finance_bills b
       SET released_by = p.created_by, released_at = p.created_at
      FROM (SELECT DISTINCT ON (bill_id) bill_id, created_by, created_at
              FROM payments.finance_payments
             WHERE tenant_id = t AND status NOT IN ('failed', 'cancelled')
             ORDER BY bill_id, created_at) p
     WHERE b.tenant_id = t AND b.status = 'paid' AND b.id = p.bill_id AND b.released_by IS NULL;
    GET DIAGNOSTICS c = ROW_COUNT; n_rel := n_rel + c;
  END LOOP;
  RAISE NOTICE '0194: backfilled accounts_passed_by on % bill(s), released_by on % bill(s) across % tenant(s)', n_pass, n_rel, cardinality(tenants);
END
$body$;
