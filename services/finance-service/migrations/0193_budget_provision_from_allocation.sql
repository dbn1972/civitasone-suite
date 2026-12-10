-- 0193_budget_provision_from_allocation.sql
-- DEFECT D-F1 (UAT FIN-01/04/06): a budget ALLOCATION (budget.finance_budget_allocation) did not authorise spend. The
-- NO_BUDGET_PROVISION / over-appropriation control for bills, payments and journals reads the BE/RE row in
-- budget.finance_budgets, which only POST /v1/finance/budgets wrote, so an allocation alone was refused until a BE row was
-- seeded by hand. Going forward the allocation write path creates / keeps that row in step (allocation-repo.ts
-- syncBudgetProvisionTx). THIS migration backfills every EXISTING allocation that has no BE/RE row: BE = RE = allocated,
-- utilised 0. An existing BE/RE row is never touched.
-- Idempotent: WHERE NOT EXISTS plus ON CONFLICT (tenant_id, head_id, fy) DO NOTHING; re-running inserts nothing.
-- RLS: both tables are FORCE RLS keyed on app.tenant_id, so tenants are enumerated first (needs the owner/superuser
-- migration role; under a NOBYPASSRLS role the list is empty and this is a safe no-op) and each tenant is written with a
-- transaction-local set_config.
-- Rollback: only rows this backfill created (be_minor = re_minor, utilised_minor = 0, created_by = the allocation's
-- updated_by) and that nothing has drawn on yet may be removed by hand.

SET lock_timeout = '5s';

DO $body$
DECLARE
  t uuid;
  tenants uuid[];
BEGIN
  SELECT COALESCE(array_agg(DISTINCT tenant_id), ARRAY[]::uuid[]) INTO tenants FROM budget.finance_budget_allocation;

  FOREACH t IN ARRAY tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);

    INSERT INTO budget.finance_budgets (tenant_id, head_id, fy, be_minor, re_minor, created_by, updated_by)
    SELECT a.tenant_id, a.head_id, a.fy, a.allocated_minor, a.allocated_minor, a.updated_by, a.updated_by
      FROM budget.finance_budget_allocation a
     WHERE a.tenant_id = t
       AND NOT EXISTS (SELECT 1 FROM budget.finance_budgets b WHERE b.tenant_id = a.tenant_id AND b.head_id = a.head_id AND b.fy = a.fy)
    ON CONFLICT (tenant_id, head_id, fy) DO NOTHING;
  END LOOP;
END
$body$;
