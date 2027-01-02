-- 0177_govt_advances.sql
-- Government loans & advances (HBA / vehicle / computer / festival / generic): application -> eligibility ->
-- sanction (maker-checker) -> disbursement -> recovery schedule (principal instalments, then interest
-- instalments) -> foreclosure -> closure. Recovery is consumed by the payroll run as the ADVANCE_RECOVERY
-- deduction (payroll/consumer.ts), the same way LOAN_EMI / ARREAR_RECOVERY flow.
-- Type rules (limits, rates, instalment caps) ship as code defaults (advances/type-rules.ts, all flagged
-- provisional); a tenant overrides a type wholesale through loans.advance_type_overrides. No policy value is
-- seeded here on purpose.
-- Additive and idempotent. Rollback:
--   DROP TABLE IF EXISTS loans.advance_recovery_postings, loans.advance_schedule, loans.advances,
--     loans.advance_number_counters, loans.advance_type_overrides;
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS loans.advances (
  id                           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                    uuid        NOT NULL,
  advance_no                   text        NOT NULL,
  employee_id                  uuid        NOT NULL,
  type_code                    varchar(32) NOT NULL,
  status                       varchar(16) NOT NULL DEFAULT 'applied',
  purpose                      text,
  requested_minor              bigint      NOT NULL,
  sanctioned_minor             bigint,
  principal_instalments        integer     NOT NULL,
  interest_instalments         integer     NOT NULL DEFAULT 0,
  interest_rate_bps            integer     NOT NULL DEFAULT 0,
  pay_level                    integer,
  basic_pay_minor              bigint,
  eligibility                  jsonb       NOT NULL DEFAULT '{}'::jsonb,
  principal_outstanding_minor  bigint      NOT NULL DEFAULT 0,
  interest_accrued_minor       bigint      NOT NULL DEFAULT 0,
  interest_recovered_minor     bigint      NOT NULL DEFAULT 0,
  recovery_start_period        varchar(7),
  applied_by                   uuid        NOT NULL,
  sanctioned_by                uuid,
  sanctioned_at                timestamptz,
  sanction_remarks             text,
  rejected_by                  uuid,
  rejected_at                  timestamptz,
  reject_reason                text,
  disbursed_by                 uuid,
  disbursed_at                 timestamptz,
  closed_at                    timestamptz,
  closure_reason               varchar(16),
  foreclosure_receipt_ref      text,
  created_at                   timestamptz NOT NULL DEFAULT now(),
  updated_at                   timestamptz NOT NULL DEFAULT now(),
  version                      integer     NOT NULL DEFAULT 1,
  CONSTRAINT advances_status_chk CHECK (status IN ('applied','sanctioned','rejected','disbursed','closed')),
  CONSTRAINT advances_closure_reason_chk CHECK (closure_reason IS NULL OR closure_reason IN ('recovered','foreclosed')),
  CONSTRAINT advances_amounts_chk CHECK (requested_minor > 0 AND principal_outstanding_minor >= 0
    AND interest_accrued_minor >= 0 AND interest_recovered_minor >= 0),
  CONSTRAINT advances_instalments_chk CHECK (principal_instalments > 0 AND interest_instalments >= 0),
  CONSTRAINT advances_no_uq UNIQUE (tenant_id, advance_no)
);
CREATE INDEX IF NOT EXISTS ix_advances_employee ON loans.advances (tenant_id, employee_id);

CREATE TABLE IF NOT EXISTS loans.advance_schedule (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                uuid        NOT NULL,
  advance_id               uuid        NOT NULL REFERENCES loans.advances(id),
  seq                      integer     NOT NULL,
  kind                     varchar(16) NOT NULL,
  due_period               varchar(7)  NOT NULL,
  amount_minor             bigint      NOT NULL,
  interest_accrued_minor   bigint      NOT NULL DEFAULT 0,
  immediate                boolean     NOT NULL DEFAULT false,
  deducted_minor           bigint      NOT NULL DEFAULT 0,
  status                   varchar(12) NOT NULL DEFAULT 'pending',
  created_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT advance_schedule_kind_chk CHECK (kind IN ('principal','interest')),
  CONSTRAINT advance_schedule_status_chk CHECK (status IN ('pending','done','foreclosed')),
  CONSTRAINT advance_schedule_amount_chk CHECK (amount_minor > 0 AND deducted_minor >= 0 AND interest_accrued_minor >= 0),
  CONSTRAINT advance_schedule_seq_uq UNIQUE (advance_id, seq)
);
CREATE INDEX IF NOT EXISTS ix_advance_schedule_due ON loans.advance_schedule (tenant_id, due_period) WHERE status = 'pending';

-- One row per (schedule row, payroll run) recovery; run_id NULL = a lump-sum foreclosure receipt
-- (schedule_id NULL too). The schedule/advance balances are always recomputed from these postings.
CREATE TABLE IF NOT EXISTS loans.advance_recovery_postings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid        NOT NULL,
  advance_id    uuid        NOT NULL REFERENCES loans.advances(id),
  schedule_id   uuid        REFERENCES loans.advance_schedule(id),
  run_id        uuid,
  kind          varchar(16) NOT NULL,
  amount_minor  bigint      NOT NULL,
  period        varchar(7)  NOT NULL,
  source        varchar(24) NOT NULL DEFAULT 'payroll',
  created_by    uuid        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT advance_postings_kind_chk CHECK (kind IN ('principal','interest')),
  CONSTRAINT advance_postings_amount_chk CHECK (amount_minor > 0),
  CONSTRAINT advance_postings_source_chk CHECK (source IN ('payroll','foreclosure_receipt'))
);
CREATE INDEX IF NOT EXISTS ix_advance_postings_run ON loans.advance_recovery_postings (tenant_id, run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_advance_postings_advance ON loans.advance_recovery_postings (advance_id);
-- A run recovers a given schedule row at most once (the run is one transaction per employee).
CREATE UNIQUE INDEX IF NOT EXISTS ux_advance_postings_run_row ON loans.advance_recovery_postings (run_id, schedule_id) WHERE run_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS loans.advance_number_counters (
  tenant_id  uuid    NOT NULL,
  year       integer NOT NULL,
  last_seq   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, year),
  CONSTRAINT advance_number_counters_seq_chk CHECK (last_seq >= 0)
);

CREATE TABLE IF NOT EXISTS loans.advance_type_overrides (
  tenant_id                uuid        NOT NULL,
  type_code                varchar(32) NOT NULL,
  name                     text        NOT NULL,
  interest_rate_bps        integer     NOT NULL DEFAULT 0,
  max_principal_minor      bigint,
  max_basic_multiple       integer,
  max_principal_instalments integer    NOT NULL,
  max_interest_instalments integer     NOT NULL DEFAULT 0,
  one_active_per_type      boolean     NOT NULL DEFAULT true,
  active                   boolean     NOT NULL DEFAULT true,
  change_reason            text        NOT NULL,
  updated_by               uuid        NOT NULL,
  updated_at               timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, type_code),
  CONSTRAINT advance_type_overrides_chk CHECK (interest_rate_bps >= 0 AND interest_rate_bps <= 10000
    AND max_principal_instalments > 0 AND max_interest_instalments >= 0
    AND (max_principal_minor IS NULL OR max_principal_minor > 0)
    AND (max_basic_multiple IS NULL OR max_basic_multiple > 0))
);

ALTER TABLE loans.advances ENABLE ROW LEVEL SECURITY;
ALTER TABLE loans.advances FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON loans.advances;
CREATE POLICY tenant_isolation_policy ON loans.advances
  USING (tenant_id = payroll.current_tenant_id())
  WITH CHECK (tenant_id = payroll.current_tenant_id());

ALTER TABLE loans.advance_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE loans.advance_schedule FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON loans.advance_schedule;
CREATE POLICY tenant_isolation_policy ON loans.advance_schedule
  USING (tenant_id = payroll.current_tenant_id())
  WITH CHECK (tenant_id = payroll.current_tenant_id());

ALTER TABLE loans.advance_recovery_postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE loans.advance_recovery_postings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON loans.advance_recovery_postings;
CREATE POLICY tenant_isolation_policy ON loans.advance_recovery_postings
  USING (tenant_id = payroll.current_tenant_id())
  WITH CHECK (tenant_id = payroll.current_tenant_id());

ALTER TABLE loans.advance_number_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE loans.advance_number_counters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON loans.advance_number_counters;
CREATE POLICY tenant_isolation_policy ON loans.advance_number_counters
  USING (tenant_id = payroll.current_tenant_id())
  WITH CHECK (tenant_id = payroll.current_tenant_id());

ALTER TABLE loans.advance_type_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE loans.advance_type_overrides FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON loans.advance_type_overrides;
CREATE POLICY tenant_isolation_policy ON loans.advance_type_overrides
  USING (tenant_id = payroll.current_tenant_id())
  WITH CHECK (tenant_id = payroll.current_tenant_id());

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'payroll_svc') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      loans.advances, loans.advance_schedule, loans.advance_recovery_postings,
      loans.advance_number_counters, loans.advance_type_overrides TO payroll_svc;
  END IF;
END $$;
