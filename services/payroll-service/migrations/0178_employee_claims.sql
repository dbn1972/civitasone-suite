-- 0178_employee_claims.sql
-- Employee claims (LTC / medical / CEA / TA-DA): submission with entitlement computed by 7th-CPC pay level ->
-- verification -> maker-checker sanction -> payment recorded (an approved payroll.payroll_reimbursements row
-- the run pays). Entitlement slabs ship as code defaults (claims/entitlement-rules.ts, all flagged
-- provisional); a tenant replaces a rule wholesale through claims.entitlement_overrides.
-- Additive and idempotent. Rollback:
--   DROP TABLE IF EXISTS claims.claims, claims.claim_number_counters, claims.entitlement_overrides; DROP SCHEMA IF EXISTS claims;
SET lock_timeout = '5s';
CREATE SCHEMA IF NOT EXISTS claims;

CREATE TABLE IF NOT EXISTS claims.claims (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid        NOT NULL,
  claim_no              text        NOT NULL,
  employee_id           uuid        NOT NULL,
  claim_type            varchar(8)  NOT NULL,
  status                varchar(20) NOT NULL DEFAULT 'submitted',
  pay_level             integer     NOT NULL,
  details               jsonb       NOT NULL DEFAULT '{}'::jsonb,
  claimed_minor         bigint      NOT NULL,
  entitlement_minor     bigint      NOT NULL,
  entitlement_breakdown jsonb       NOT NULL DEFAULT '{}'::jsonb,
  approved_minor        bigint,
  block_year            varchar(9),
  academic_year         varchar(9),
  child_ref             text,
  submitted_by          uuid        NOT NULL,
  verified_by           uuid,
  verified_at           timestamptz,
  verification_note     text,
  sanctioned_by         uuid,
  sanctioned_at         timestamptz,
  sanction_remarks      text,
  rejected_by           uuid,
  rejected_at           timestamptz,
  reject_reason         text,
  payment_period        varchar(7),
  payment_recorded_by   uuid,
  payment_recorded_at   timestamptz,
  reimbursement_id      uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  version               integer     NOT NULL DEFAULT 1,
  CONSTRAINT claims_type_chk CHECK (claim_type IN ('ltc','medical','cea','tada')),
  CONSTRAINT claims_status_chk CHECK (status IN ('submitted','verified','sanctioned','rejected','payment_recorded')),
  CONSTRAINT claims_amounts_chk CHECK (claimed_minor > 0 AND entitlement_minor >= 0 AND (approved_minor IS NULL OR approved_minor >= 0)),
  CONSTRAINT claims_no_uq UNIQUE (tenant_id, claim_no)
);
CREATE INDEX IF NOT EXISTS ix_claims_employee ON claims.claims (tenant_id, employee_id, claim_type);
-- One live CEA claim per child per academic year (a rejected one frees the slot).
CREATE UNIQUE INDEX IF NOT EXISTS ux_claims_cea_child_year ON claims.claims (tenant_id, employee_id, child_ref, academic_year)
  WHERE claim_type = 'cea' AND status <> 'rejected';

CREATE TABLE IF NOT EXISTS claims.claim_number_counters (
  tenant_id  uuid    NOT NULL,
  year       integer NOT NULL,
  last_seq   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, year),
  CONSTRAINT claim_number_counters_seq_chk CHECK (last_seq >= 0)
);

CREATE TABLE IF NOT EXISTS claims.entitlement_overrides (
  tenant_id       uuid        NOT NULL,
  rule_code       varchar(40) NOT NULL,
  pay_level_from  integer     NOT NULL,
  pay_level_to    integer     NOT NULL,
  value           bigint,
  text_value      text,
  change_reason   text        NOT NULL,
  updated_by      uuid        NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, rule_code, pay_level_from),
  CONSTRAINT entitlement_overrides_levels_chk CHECK (pay_level_from >= 1 AND pay_level_to >= pay_level_from AND pay_level_to <= 18),
  CONSTRAINT entitlement_overrides_value_chk CHECK (value IS NOT NULL OR text_value IS NOT NULL)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['claims','claim_number_counters','entitlement_overrides'] LOOP
    EXECUTE format('ALTER TABLE claims.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE claims.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON claims.%I', t);
    EXECUTE format('CREATE POLICY tenant_isolation_policy ON claims.%I USING (tenant_id = payroll.current_tenant_id()) WITH CHECK (tenant_id = payroll.current_tenant_id())', t);
  END LOOP;
END $$;
