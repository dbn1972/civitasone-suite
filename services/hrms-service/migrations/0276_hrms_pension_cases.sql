-- 0276: pension.hrms_pension_cases (+ PPO, PPO counters, revisions, family-pension awards) -- the end-to-end
-- retirement case: superannuation / voluntary / premature, commutation (restored after 15 years), gratuity
-- linkage, sanction with maker-checker, Pension Payment Order, pension revision on a pay-commission event and
-- family pension (enhanced -> normal). All money is bigint paise. Written only through the CQRS command/consumer
-- path (hrms.pension.* / hrms.pension_case.*), never from a route handler.
--
-- Additive and idempotent; nothing existing reads or depends on it (pension.hrms_pension_records is untouched).
-- Rollback:
--   DROP TABLE IF EXISTS pension.hrms_family_pension_awards, pension.hrms_pension_revisions,
--     pension.hrms_pension_ppo, pension.hrms_pension_ppo_counters, pension.hrms_pension_cases;
SET lock_timeout = '5s';
CREATE SCHEMA IF NOT EXISTS pension;

CREATE TABLE IF NOT EXISTS pension.hrms_pension_cases (
  id                          uuid         PRIMARY KEY,
  tenant_id                   uuid         NOT NULL,
  employee_id                 uuid         NOT NULL,
  retirement_type             varchar(16)  NOT NULL,
  pension_scheme              varchar(8)   NOT NULL,
  retirement_date             date         NOT NULL,
  date_of_joining             date         NOT NULL,
  date_of_birth               date,
  last_basic_minor            bigint       NOT NULL DEFAULT 0,
  da_rate_pct                 numeric(6,2) NOT NULL DEFAULT 0,
  non_qualifying_days         integer      NOT NULL DEFAULT 0,
  el_balance_days             integer      NOT NULL DEFAULT 0,
  el_encashment_cap_days      integer,
  avg_emoluments_minor        bigint       NOT NULL DEFAULT 0,
  qualifying_half_years       integer      NOT NULL DEFAULT 0,
  weightage_half_years        integer      NOT NULL DEFAULT 0,
  qualifying_years            numeric(6,2) NOT NULL DEFAULT 0,
  eligible                    boolean      NOT NULL DEFAULT false,
  ineligible_reason           text,
  monthly_pension_minor       bigint       NOT NULL DEFAULT 0,
  commute_pct                 numeric(5,2) NOT NULL DEFAULT 0,
  commuted_monthly_minor      bigint       NOT NULL DEFAULT 0,
  commuted_value_minor        bigint       NOT NULL DEFAULT 0,
  residual_pension_minor      bigint       NOT NULL DEFAULT 0,
  commutation_restore_on      date,
  dcrg_minor                  bigint       NOT NULL DEFAULT 0,
  el_encashment_minor         bigint       NOT NULL DEFAULT 0,
  family_pension_normal_minor   bigint     NOT NULL DEFAULT 0,
  family_pension_enhanced_minor bigint     NOT NULL DEFAULT 0,
  breakdown                   jsonb        NOT NULL DEFAULT '{}'::jsonb,
  status                      varchar(20)  NOT NULL DEFAULT 'computed',
  proposed_by                 uuid,
  proposed_at                 timestamptz,
  sanctioned_by               uuid,
  sanctioned_at               timestamptz,
  decision_note               text,
  ppo_number                  varchar(32),
  created_at                  timestamptz  NOT NULL DEFAULT now(),
  updated_at                  timestamptz  NOT NULL DEFAULT now(),
  created_by                  uuid         NOT NULL,
  updated_by                  uuid         NOT NULL,
  version                     integer      NOT NULL DEFAULT 1,
  CONSTRAINT hrms_pension_cases_type_chk CHECK (retirement_type IN ('superannuation', 'voluntary', 'premature')),
  CONSTRAINT hrms_pension_cases_status_chk CHECK (status IN ('computed', 'pending_sanction', 'sanctioned', 'returned')),
  CONSTRAINT hrms_pension_cases_money_chk CHECK (last_basic_minor >= 0 AND monthly_pension_minor >= 0 AND commuted_value_minor >= 0
    AND residual_pension_minor >= 0 AND dcrg_minor >= 0 AND el_encashment_minor >= 0),
  CONSTRAINT hrms_pension_cases_maker_checker_chk CHECK (sanctioned_by IS NULL OR (sanctioned_by <> proposed_by AND sanctioned_by <> created_by))
);
-- one open case per employee (a returned case is reworked in place, not duplicated)
CREATE UNIQUE INDEX IF NOT EXISTS hrms_pension_cases_employee_uq ON pension.hrms_pension_cases (tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS hrms_pension_cases_status_idx ON pension.hrms_pension_cases (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS pension.hrms_pension_ppo_counters (
  tenant_id   uuid    NOT NULL,
  year        integer NOT NULL,
  last_seq    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, year)
);

CREATE TABLE IF NOT EXISTS pension.hrms_pension_ppo (
  id            uuid         PRIMARY KEY,
  tenant_id     uuid         NOT NULL,
  case_id       uuid         NOT NULL,
  employee_id   uuid         NOT NULL,
  ppo_number    varchar(32)  NOT NULL,
  issued_on     date         NOT NULL,
  issued_by     uuid         NOT NULL,
  revision_no   integer      NOT NULL DEFAULT 0,
  snapshot      jsonb        NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  created_by    uuid         NOT NULL,
  updated_by    uuid         NOT NULL,
  version       integer      NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS hrms_pension_ppo_number_uq ON pension.hrms_pension_ppo (tenant_id, ppo_number);
CREATE UNIQUE INDEX IF NOT EXISTS hrms_pension_ppo_case_uq ON pension.hrms_pension_ppo (tenant_id, case_id);

CREATE TABLE IF NOT EXISTS pension.hrms_pension_revisions (
  id                       uuid         PRIMARY KEY,
  tenant_id                uuid         NOT NULL,
  case_id                  uuid         NOT NULL,
  event_code               varchar(32)  NOT NULL,
  effective_from           date         NOT NULL,
  fitment_factor_bps       integer      NOT NULL,
  reason                   text         NOT NULL,
  previous_monthly_minor   bigint       NOT NULL,
  revised_monthly_minor    bigint       NOT NULL,
  previous_residual_minor  bigint       NOT NULL,
  revised_residual_minor   bigint       NOT NULL,
  status                   varchar(12)  NOT NULL DEFAULT 'pending',
  proposed_by              uuid         NOT NULL,
  decided_by               uuid,
  decided_at               timestamptz,
  decision_note            text,
  created_at               timestamptz  NOT NULL DEFAULT now(),
  updated_at               timestamptz  NOT NULL DEFAULT now(),
  created_by               uuid         NOT NULL,
  updated_by               uuid         NOT NULL,
  version                  integer      NOT NULL DEFAULT 1,
  CONSTRAINT hrms_pension_revisions_status_chk CHECK (status IN ('pending', 'approved', 'rejected')),
  CONSTRAINT hrms_pension_revisions_fitment_chk CHECK (fitment_factor_bps > 0),
  CONSTRAINT hrms_pension_revisions_maker_checker_chk CHECK (decided_by IS NULL OR decided_by <> proposed_by)
);
-- one pending revision per case at a time; an event is applied once per case
CREATE UNIQUE INDEX IF NOT EXISTS hrms_pension_revisions_pending_uq ON pension.hrms_pension_revisions (tenant_id, case_id) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS hrms_pension_revisions_event_uq ON pension.hrms_pension_revisions (tenant_id, case_id, event_code) WHERE status <> 'rejected';

CREATE TABLE IF NOT EXISTS pension.hrms_family_pension_awards (
  id                    uuid         PRIMARY KEY,
  tenant_id             uuid         NOT NULL,
  employee_id           uuid         NOT NULL,
  case_id               uuid,
  beneficiary_name      text         NOT NULL,
  relationship          varchar(24)  NOT NULL,
  death_date            date         NOT NULL,
  deceased_dob          date,
  last_basic_minor      bigint       NOT NULL,
  enhanced_monthly_minor bigint      NOT NULL,
  normal_monthly_minor  bigint       NOT NULL,
  enhanced_until        date         NOT NULL,
  status                varchar(12)  NOT NULL DEFAULT 'pending',
  proposed_by           uuid         NOT NULL,
  decided_by            uuid,
  decided_at            timestamptz,
  decision_note         text,
  created_at            timestamptz  NOT NULL DEFAULT now(),
  updated_at            timestamptz  NOT NULL DEFAULT now(),
  created_by            uuid         NOT NULL,
  updated_by            uuid         NOT NULL,
  version               integer      NOT NULL DEFAULT 1,
  CONSTRAINT hrms_family_pension_awards_status_chk CHECK (status IN ('pending', 'sanctioned', 'rejected')),
  CONSTRAINT hrms_family_pension_awards_rel_chk CHECK (relationship IN ('spouse', 'child', 'parent', 'dependent_other')),
  CONSTRAINT hrms_family_pension_awards_maker_checker_chk CHECK (decided_by IS NULL OR decided_by <> proposed_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS hrms_family_pension_awards_open_uq ON pension.hrms_family_pension_awards (tenant_id, employee_id) WHERE status <> 'rejected';

ALTER TABLE pension.hrms_pension_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE pension.hrms_pension_cases FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON pension.hrms_pension_cases;
CREATE POLICY tenant_isolation_policy ON pension.hrms_pension_cases
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

ALTER TABLE pension.hrms_pension_ppo_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE pension.hrms_pension_ppo_counters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON pension.hrms_pension_ppo_counters;
CREATE POLICY tenant_isolation_policy ON pension.hrms_pension_ppo_counters
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

ALTER TABLE pension.hrms_pension_ppo ENABLE ROW LEVEL SECURITY;
ALTER TABLE pension.hrms_pension_ppo FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON pension.hrms_pension_ppo;
CREATE POLICY tenant_isolation_policy ON pension.hrms_pension_ppo
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

ALTER TABLE pension.hrms_pension_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pension.hrms_pension_revisions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON pension.hrms_pension_revisions;
CREATE POLICY tenant_isolation_policy ON pension.hrms_pension_revisions
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

ALTER TABLE pension.hrms_family_pension_awards ENABLE ROW LEVEL SECURITY;
ALTER TABLE pension.hrms_family_pension_awards FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON pension.hrms_family_pension_awards;
CREATE POLICY tenant_isolation_policy ON pension.hrms_family_pension_awards
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

DO $$
DECLARE
  t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_svc') THEN
    FOREACH t IN ARRAY ARRAY['hrms_pension_cases', 'hrms_pension_ppo_counters', 'hrms_pension_ppo', 'hrms_pension_revisions', 'hrms_family_pension_awards'] LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON pension.%I TO hrms_svc', t);
    END LOOP;
  END IF;
END $$;
