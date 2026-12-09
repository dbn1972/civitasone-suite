-- 0192_municipal_fee_receipt_head_all_tenants.sql
-- DEFECT: control head 0075 (municipal_fee_receipt, MUNICIPAL_FEE_RECEIPT_HEAD_CODE) was seeded ONLY for the default
-- tenant (migration 0070). treasury/consumer.ts resolves it by code per tenant, so on every other tenant
-- finance.challan.create (from trade-service / vendor-service) failed with MISSING_CONTROL_HEAD and dead-lettered.
-- Going forward the head is part of the onboarding seed (src/modules/gl/standard-heads.ts, core heads). THIS migration
-- backfills every EXISTING tenant that already has a chart of accounts but lacks 0075.
--
-- Shape = the onboarding seed row (seedGlHeadsTx): level 0, classification 'income', hoa_code NULL, is_control false,
-- statement_class NULL, created_by/updated_by = the system actor. Only a MISSING head is added; an existing 0075 is
-- never touched.
-- Idempotent: WHERE NOT EXISTS plus ON CONFLICT (tenant_id, code) DO NOTHING; re-running inserts nothing.
-- RLS: budget.finance_heads is FORCE RLS keyed on app.tenant_id, so tenants are enumerated first (this needs a role
-- that bypasses RLS, i.e. the owner/superuser migration role; under a NOBYPASSRLS role the list is empty and this is a
-- safe no-op -- then run scripts/backfill-standard-gl-heads.ts --apply as the owner role, which now includes 0075),
-- and each tenant is written with a transaction-local set_config (SET LOCAL semantics, PERF-001: never a session SET).
-- Rollback: DELETE FROM budget.finance_heads WHERE code = '0075'
--             AND created_by = '00000000-0000-0000-0000-000000000000' (only if nothing has posted to it yet).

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
    SELECT gen_random_uuid(), t, '0075', 'Municipal Licence & Permit Fees (Non-Tax Revenue)', 0, 'income', false,
           '00000000-0000-0000-0000-000000000000'::uuid, '00000000-0000-0000-0000-000000000000'::uuid
    WHERE NOT EXISTS (SELECT 1 FROM budget.finance_heads h WHERE h.tenant_id = t AND h.code = '0075')
    ON CONFLICT (tenant_id, code) DO NOTHING;
  END LOOP;
END
$body$;
