-- 0175_run_period_unique_cancelled_aware.sql
--
-- UAT: a second regular run for a tenant+month returned 500 UPSTREAM_ERROR (a raw
-- unique violation on ux_payroll_runs_tenant_month_regular) and a CANCELLED run
-- still blocked its month.
--
-- Decision: one live regular run per (tenant, month, DDO, pay group) -- the scope
-- migration 0083 introduced -- where "live" means status NOT IN ('failed','cancelled').
-- Different pay groups / DDOs of the same month therefore never collide, and a
-- cancelled or failed run frees its slot. The application pre-check
-- (commands.ts / consumer.ts) uses the same predicate and maps any racing
-- violation of these indexes to 409 DUPLICATE_RUN_FOR_PERIOD.
--
-- Databases that missed 0014/0083 still carry the older, narrower indexes
-- (tenant+month only, or without pay group, or not excluding cancelled): drop
-- them and (re)create the scoped one. Additive-equivalent and idempotent.

SET lock_timeout = '5s';

DROP INDEX IF EXISTS payroll.ux_payroll_runs_tenant_month_active;
DROP INDEX IF EXISTS payroll.ux_payroll_runs_tenant_month_regular;
DROP INDEX IF EXISTS payroll.ux_payroll_runs_tenant_month_ddo_regular;

CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_runs_tenant_month_scope_regular
  ON payroll.payroll_runs (tenant_id, month, COALESCE(ddo_code, '__ALL__'),
                           COALESCE(pay_group_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status <> 'failed' AND status <> 'cancelled' AND run_type = 'regular';
