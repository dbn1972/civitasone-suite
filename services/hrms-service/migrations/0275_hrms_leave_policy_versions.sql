-- 0275: leave.hrms_leave_policies -- tenant-configurable, EFFECTIVE-DATED leave policy versions.
--
-- One row per (tenant, leave type code, effective_from): a slowly-changing-dimension history. The
-- applicable version for a date is the APPROVED row with the greatest effective_from <= that date.
-- A new version is PROPOSED (status 'pending') and becomes live only when a DIFFERENT admin approves it
-- (maker-checker, enforced in the consumer and by decided_by <> requested_by below).
--
-- Back-compat: the hard-coded catalogue that used to live only in modules/leave/rules-engine.ts
-- (EL 30/yr, max accumulation 300, 1-year service gate ...) is seeded here, per tenant that already has
-- leave types, as the initial version (effective_from 2000-01-01, source 'system_default'). A tenant with
-- no seeded rows resolves to the identical built-in baseline in code, so results never change until an
-- admin approves a 'configured' version.
--
-- Additive and idempotent. Rollback: DROP TABLE IF EXISTS leave.hrms_leave_policies;
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS leave.hrms_leave_policies (
  id                          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                   uuid          NOT NULL,
  leave_type_code             varchar(16)   NOT NULL,
  effective_from              date          NOT NULL,
  status                      varchar(12)   NOT NULL DEFAULT 'pending',
  source                      varchar(16)   NOT NULL DEFAULT 'configured',
  accrual_frequency           varchar(12)   NOT NULL DEFAULT 'none',
  accrual_per_period          numeric(8,3)  NOT NULL DEFAULT 0,
  accrual_per_completed_month numeric(10,6) NOT NULL DEFAULT 0,
  max_days_per_year           integer       NOT NULL DEFAULT 0,
  max_accumulation            integer       NOT NULL DEFAULT 0,
  carry_forward               boolean       NOT NULL DEFAULT false,
  carry_forward_cap           integer,
  encashment_rule             varchar(16)   NOT NULL DEFAULT 'none',
  encashment_max_days         integer       NOT NULL DEFAULT 0,
  min_service_months          integer       NOT NULL DEFAULT 0,
  count_method                varchar(16)   NOT NULL DEFAULT 'calendar',
  max_continuous_days         integer       NOT NULL DEFAULT 365,
  sandwich_rule               boolean       NOT NULL DEFAULT false,
  prefix_suffix_rule          boolean       NOT NULL DEFAULT false,
  half_pay_conversion_ratio   numeric(5,2),
  reason                      text,
  requested_by                uuid          NOT NULL,
  decided_by                  uuid,
  decided_at                  timestamptz,
  decision_note               text,
  created_at                  timestamptz   NOT NULL DEFAULT now(),
  updated_at                  timestamptz   NOT NULL DEFAULT now(),
  created_by                  uuid          NOT NULL,
  updated_by                  uuid          NOT NULL,
  version                     integer       NOT NULL DEFAULT 1,
  CONSTRAINT hrms_leave_policies_status_chk CHECK (status IN ('pending', 'approved', 'rejected')),
  CONSTRAINT hrms_leave_policies_source_chk CHECK (source IN ('system_default', 'configured')),
  CONSTRAINT hrms_leave_policies_freq_chk CHECK (accrual_frequency IN ('none', 'monthly', 'half_yearly', 'yearly')),
  CONSTRAINT hrms_leave_policies_encash_chk CHECK (encashment_rule IN ('none', 'on_retirement', 'in_service', 'any')),
  CONSTRAINT hrms_leave_policies_count_chk CHECK (count_method IN ('calendar', 'working_days')),
  CONSTRAINT hrms_leave_policies_nonneg_chk CHECK (
    accrual_per_period >= 0 AND accrual_per_completed_month >= 0 AND max_days_per_year >= 0 AND max_accumulation >= 0
    AND min_service_months >= 0 AND encashment_max_days >= 0 AND max_continuous_days >= 1
    AND (carry_forward_cap IS NULL OR carry_forward_cap >= 0)),
  CONSTRAINT hrms_leave_policies_maker_checker_chk CHECK (decided_by IS NULL OR source = 'system_default' OR decided_by <> requested_by)
);

-- One live or pending version per (tenant, type, effective date); a rejected one frees the slot.
CREATE UNIQUE INDEX IF NOT EXISTS hrms_leave_policies_version_uq
  ON leave.hrms_leave_policies (tenant_id, leave_type_code, effective_from) WHERE status <> 'rejected';
CREATE INDEX IF NOT EXISTS hrms_leave_policies_lookup_idx
  ON leave.hrms_leave_policies (tenant_id, leave_type_code, effective_from DESC);

ALTER TABLE leave.hrms_leave_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave.hrms_leave_policies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON leave.hrms_leave_policies;
CREATE POLICY tenant_isolation_policy ON leave.hrms_leave_policies
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_svc') THEN
    GRANT SELECT, INSERT, UPDATE ON leave.hrms_leave_policies TO hrms_svc;
  END IF;
END $$;

-- ── Seed: the current hard-coded catalogue as each existing tenant's initial version ──────────────
-- Values mirror rules-engine.ts LEAVE_POLICIES and year-end.ts (EL 15 per half-year + 2.5 per completed
-- month, cap 300; HPL 10 per half-year + 5/3 per month; CL 8 per year). Per-tenant loop so the tenant
-- GUC (and therefore RLS) is honoured; a run that cannot see other tenants' leave types seeds nothing,
-- and the in-code baseline then yields the identical values.
DO $$
DECLARE
  t uuid;
BEGIN
  FOR t IN SELECT DISTINCT tenant_id FROM leave.hrms_leave_types LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    INSERT INTO leave.hrms_leave_policies
      (tenant_id, leave_type_code, effective_from, status, source, accrual_frequency, accrual_per_period, accrual_per_completed_month,
       max_days_per_year, max_accumulation, carry_forward, encashment_rule, encashment_max_days, min_service_months, count_method,
       max_continuous_days, sandwich_rule, prefix_suffix_rule, half_pay_conversion_ratio, reason, requested_by, created_by, updated_by)
    SELECT t, v.code, DATE '2000-01-01', 'approved', 'system_default', v.freq, v.per_period, v.per_month,
           v.max_days, v.max_acc, v.carry, v.enc_rule, v.enc_max, v.min_months, v.cmethod,
           v.max_cont, v.sandwich, v.prefix, v.hp_ratio,
           'Initial version: the statutory defaults previously hard-coded in the leave rules engine',
           '00000000-0000-0000-0000-000000000000'::uuid, '00000000-0000-0000-0000-000000000000'::uuid, '00000000-0000-0000-0000-000000000000'::uuid
    FROM (VALUES
      ('CL',   'yearly',      8::numeric,   0::numeric,        8,   8,   false, 'none', 0,   0,  'calendar',     8,   true,  true,  NULL::numeric),
      ('EL',   'half_yearly', 15::numeric,  2.5::numeric,      30,  300, true,  'any',  300, 12, 'working_days', 180, false, false, NULL),
      ('HPL',  'half_yearly', 10::numeric,  1.666667::numeric, 20,  9999,true,  'none', 0,   0,  'calendar',     180, false, false, 2.00),
      ('COML', 'none',        0::numeric,   0::numeric,        0,   0,   false, 'none', 0,   0,  'calendar',     180, false, false, 2.00),
      ('ML',   'none',        0::numeric,   0::numeric,        180, 180, false, 'none', 0,   0,  'calendar',     180, false, false, NULL),
      ('PL',   'none',        0::numeric,   0::numeric,        15,  15,  false, 'none', 0,   0,  'calendar',     15,  false, false, NULL),
      ('CCL',  'none',        0::numeric,   0::numeric,        365, 730, false, 'none', 0,   0,  'calendar',     365, false, false, NULL),
      ('SL',   'none',        0::numeric,   0::numeric,        365, 730, false, 'none', 0,   60, 'calendar',     730, false, false, NULL),
      ('SCL',  'none',        0::numeric,   0::numeric,        10,  10,  false, 'none', 0,   0,  'calendar',     10,  false, false, NULL),
      ('CO',   'none',        0::numeric,   0::numeric,        0,   0,   false, 'none', 0,   0,  'calendar',     3,   false, false, NULL)
    ) AS v(code, freq, per_period, per_month, max_days, max_acc, carry, enc_rule, enc_max, min_months, cmethod, max_cont, sandwich, prefix, hp_ratio)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;
