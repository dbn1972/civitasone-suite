-- 0197_grants_disbursed_expense_head.sql
-- PRJ-08: grant releases now post Dr 5600 Grants-in-Aid Disbursed / Cr 1100 Bank (modules/grant-disbursement). New tenants get
-- 5600 from the onboarding seed (standard-heads.ts core heads); THIS migration backfills every EXISTING tenant with a chart.
-- Same shape/RLS handling as 0192: tenants enumerated first (needs an RLS-bypassing owner role; under NOBYPASSRLS it is a safe
-- no-op -- then run scripts/backfill-standard-gl-heads.ts --apply), each tenant written under a transaction-local set_config.
-- Idempotent: WHERE NOT EXISTS + ON CONFLICT (tenant_id, code) DO NOTHING. Only a MISSING head is added.
-- Rollback: DELETE FROM budget.finance_heads WHERE code = '5600' AND created_by = '00000000-0000-0000-0000-000000000000'
--           (only if nothing has posted to it yet).

SET lock_timeout = '5s';

DO $body$
DECLARE
  t uuid;
  tenants uuid[];
BEGIN
  SELECT COALESCE(array_agg(DISTINCT tenant_id), ARRAY[]::uuid[]) INTO tenants FROM budget.finance_heads;

  FOREACH t IN ARRAY tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);

    INSERT INTO budget.finance_heads (id, tenant_id, code, name, level, classification, is_control, created_by, updated_by)
    SELECT gen_random_uuid(), t, '5600', 'Grants-in-Aid Disbursed', 0, 'expense', false,
           '00000000-0000-0000-0000-000000000000'::uuid, '00000000-0000-0000-0000-000000000000'::uuid
    WHERE NOT EXISTS (SELECT 1 FROM budget.finance_heads h WHERE h.tenant_id = t AND h.code = '5600')
    ON CONFLICT (tenant_id, code) DO NOTHING;
  END LOOP;
END
$body$;
