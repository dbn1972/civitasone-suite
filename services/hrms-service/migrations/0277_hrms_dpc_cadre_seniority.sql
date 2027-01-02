-- 0277: DPC (Departmental Promotion Committee) workflow + versioned cadre/grade seniority lists.
--
--  * seniority.hrms_seniority_lists / _entries: additive columns for PER-CADRE/GRADE lists with a deterministic,
--    recorded tie-break rule and a per-scope VERSION number. A newer version supersedes an unapproved older one;
--    approved lists are never touched. Existing lists keep NULLs and behave exactly as before.
--  * seniority.hrms_grade_seniority: the date an officer entered their present grade (initial appointment or
--    promotion) -- what the seniority list ranks on, so a promotion changes seniority in the NEW grade.
--  * seniority.hrms_dpc_cases / _candidates / _promotion_orders: eligibility screening, panel (fit / unfit /
--    deferred), meeting record + minutes, and the promotion order (maker-checker).
--
-- Additive and idempotent. Rollback:
--   DROP TABLE IF EXISTS seniority.hrms_dpc_promotion_orders, seniority.hrms_dpc_candidates, seniority.hrms_dpc_cases,
--     seniority.hrms_grade_seniority;
--   ALTER TABLE seniority.hrms_seniority_lists DROP COLUMN IF EXISTS scope_key, DROP COLUMN IF EXISTS version_no,
--     DROP COLUMN IF EXISTS tie_break_rule, DROP COLUMN IF EXISTS pay_grade;
--   ALTER TABLE seniority.hrms_seniority_list_entries DROP COLUMN IF EXISTS date_in_grade, DROP COLUMN IF EXISTS roster_point,
--     DROP COLUMN IF EXISTS tie_break_trace;
SET lock_timeout = '5s';

ALTER TABLE seniority.hrms_seniority_lists ADD COLUMN IF NOT EXISTS scope_key      text;
ALTER TABLE seniority.hrms_seniority_lists ADD COLUMN IF NOT EXISTS version_no     integer;
ALTER TABLE seniority.hrms_seniority_lists ADD COLUMN IF NOT EXISTS tie_break_rule text;
ALTER TABLE seniority.hrms_seniority_lists ADD COLUMN IF NOT EXISTS pay_grade      text;
ALTER TABLE seniority.hrms_seniority_lists DROP CONSTRAINT IF EXISTS hrms_seniority_lists_status_check;
ALTER TABLE seniority.hrms_seniority_lists ADD CONSTRAINT hrms_seniority_lists_status_check CHECK (status IN ('generated', 'approved', 'superseded'));
CREATE UNIQUE INDEX IF NOT EXISTS hrms_seniority_lists_scope_version_uq
  ON seniority.hrms_seniority_lists (tenant_id, scope_key, version_no) WHERE scope_key IS NOT NULL;

ALTER TABLE seniority.hrms_seniority_list_entries ADD COLUMN IF NOT EXISTS date_in_grade  date;
ALTER TABLE seniority.hrms_seniority_list_entries ADD COLUMN IF NOT EXISTS roster_point   integer;
ALTER TABLE seniority.hrms_seniority_list_entries ADD COLUMN IF NOT EXISTS tie_break_trace text;

CREATE TABLE IF NOT EXISTS seniority.hrms_grade_seniority (
  id              uuid        PRIMARY KEY,
  tenant_id       uuid        NOT NULL,
  employee_id     uuid        NOT NULL,
  designation_id  uuid        NOT NULL,
  seniority_date  date        NOT NULL,
  source          varchar(16) NOT NULL,
  dpc_case_id     uuid,
  order_id        uuid,
  panel_rank      integer,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid        NOT NULL,
  CONSTRAINT hrms_grade_seniority_source_chk CHECK (source IN ('appointment', 'promotion'))
);
CREATE UNIQUE INDEX IF NOT EXISTS hrms_grade_seniority_emp_desig_uq ON seniority.hrms_grade_seniority (tenant_id, employee_id, designation_id);

CREATE TABLE IF NOT EXISTS seniority.hrms_dpc_cases (
  id                       uuid         PRIMARY KEY,
  tenant_id                uuid         NOT NULL,
  vacancy_year             varchar(9)   NOT NULL,
  department_id            uuid,
  feeder_designation_id    uuid         NOT NULL,
  target_designation_id    uuid         NOT NULL,
  as_of                    date         NOT NULL,
  vacancies                integer      NOT NULL,
  min_qualifying_years     numeric(4,1) NOT NULL,
  apar_benchmark_grade     numeric(4,2) NOT NULL,
  apar_years               integer      NOT NULL,
  seniority_list_id        uuid,
  status                   varchar(16)  NOT NULL DEFAULT 'screened',
  panel_prepared_by        uuid,
  panel_prepared_at        timestamptz,
  meeting_date             date,
  venue                    text,
  chairperson              text,
  members                  jsonb        NOT NULL DEFAULT '[]'::jsonb,
  minutes                  text,
  meeting_recorded_by      uuid,
  remarks                  text,
  created_at               timestamptz  NOT NULL DEFAULT now(),
  updated_at               timestamptz  NOT NULL DEFAULT now(),
  created_by               uuid         NOT NULL,
  updated_by               uuid         NOT NULL,
  version                  integer      NOT NULL DEFAULT 1,
  CONSTRAINT hrms_dpc_cases_status_chk CHECK (status IN ('screened', 'panel_prepared', 'held', 'orders_proposed', 'closed')),
  CONSTRAINT hrms_dpc_cases_vacancies_chk CHECK (vacancies >= 1)
);
CREATE INDEX IF NOT EXISTS hrms_dpc_cases_status_idx ON seniority.hrms_dpc_cases (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS seniority.hrms_dpc_candidates (
  id                  uuid         PRIMARY KEY,
  tenant_id           uuid         NOT NULL,
  dpc_case_id         uuid         NOT NULL,
  employee_id         uuid         NOT NULL,
  seniority_rank      integer      NOT NULL,
  date_in_grade       date         NOT NULL,
  qualifying_years    numeric(5,2) NOT NULL,
  apar_count          integer      NOT NULL DEFAULT 0,
  apar_min_grade      numeric(4,2),
  apar_avg_grade      numeric(4,2),
  eligible            boolean      NOT NULL,
  ineligible_reasons  jsonb        NOT NULL DEFAULT '[]'::jsonb,
  recommendation      varchar(10)  NOT NULL DEFAULT 'pending',
  recommendation_remarks text,
  panel_position      integer,
  empanelled          boolean      NOT NULL DEFAULT false,
  created_at          timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT hrms_dpc_candidates_reco_chk CHECK (recommendation IN ('pending', 'fit', 'unfit', 'deferred')),
  CONSTRAINT hrms_dpc_candidates_only_eligible_chk CHECK (eligible OR recommendation = 'pending')
);
CREATE UNIQUE INDEX IF NOT EXISTS hrms_dpc_candidates_case_emp_uq ON seniority.hrms_dpc_candidates (tenant_id, dpc_case_id, employee_id);
CREATE INDEX IF NOT EXISTS hrms_dpc_candidates_case_idx ON seniority.hrms_dpc_candidates (tenant_id, dpc_case_id, seniority_rank);

CREATE TABLE IF NOT EXISTS seniority.hrms_dpc_promotion_orders (
  id                uuid         PRIMARY KEY,
  tenant_id         uuid         NOT NULL,
  dpc_case_id       uuid         NOT NULL,
  employee_id       uuid         NOT NULL,
  from_desig_id     uuid         NOT NULL,
  to_desig_id       uuid         NOT NULL,
  panel_position    integer      NOT NULL,
  order_ref         varchar(100) NOT NULL,
  effective_date    date         NOT NULL,
  new_basic_minor   bigint,
  status            varchar(12)  NOT NULL DEFAULT 'proposed',
  proposed_by       uuid         NOT NULL,
  decided_by        uuid,
  decided_at        timestamptz,
  decision_note     text,
  promotion_id      uuid,
  created_at        timestamptz  NOT NULL DEFAULT now(),
  updated_at        timestamptz  NOT NULL DEFAULT now(),
  created_by        uuid         NOT NULL,
  updated_by        uuid         NOT NULL,
  version           integer      NOT NULL DEFAULT 1,
  CONSTRAINT hrms_dpc_orders_status_chk CHECK (status IN ('proposed', 'approved', 'rejected')),
  CONSTRAINT hrms_dpc_orders_maker_checker_chk CHECK (decided_by IS NULL OR decided_by <> proposed_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS hrms_dpc_orders_case_emp_uq ON seniority.hrms_dpc_promotion_orders (tenant_id, dpc_case_id, employee_id);

ALTER TABLE seniority.hrms_grade_seniority ENABLE ROW LEVEL SECURITY;
ALTER TABLE seniority.hrms_grade_seniority FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON seniority.hrms_grade_seniority;
CREATE POLICY tenant_isolation_policy ON seniority.hrms_grade_seniority
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

ALTER TABLE seniority.hrms_dpc_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE seniority.hrms_dpc_cases FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON seniority.hrms_dpc_cases;
CREATE POLICY tenant_isolation_policy ON seniority.hrms_dpc_cases
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

ALTER TABLE seniority.hrms_dpc_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE seniority.hrms_dpc_candidates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON seniority.hrms_dpc_candidates;
CREATE POLICY tenant_isolation_policy ON seniority.hrms_dpc_candidates
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

ALTER TABLE seniority.hrms_dpc_promotion_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE seniority.hrms_dpc_promotion_orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON seniority.hrms_dpc_promotion_orders;
CREATE POLICY tenant_isolation_policy ON seniority.hrms_dpc_promotion_orders
  USING (tenant_id = employee.current_tenant_id())
  WITH CHECK (tenant_id = employee.current_tenant_id());

DO $$
DECLARE
  t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_svc') THEN
    FOREACH t IN ARRAY ARRAY['hrms_grade_seniority', 'hrms_dpc_cases', 'hrms_dpc_candidates', 'hrms_dpc_promotion_orders'] LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON seniority.%I TO hrms_svc', t);
    END LOOP;
  END IF;
END $$;
