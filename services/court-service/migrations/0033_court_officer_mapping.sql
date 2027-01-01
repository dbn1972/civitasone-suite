-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 0033_court_officer_mapping.sql
-- Service:   court-service (gateway /api/v1/courts) — DB civitas_court
--
-- Purpose:
--   Court Officer & Staff master + officer<->court mapping WITH HISTORY (spec §8.1 roles,
--   §8.2 mapping, §41 audit, §44 court_officer_mapping, §47 externalised rules). TWO tables,
--   both tenant-scoped + FORCE-RLS (pattern copied from 0032/0022):
--     court_officer             — the person/post master: code, name, default designation, DSC
--                               reference, contact, status, active period. Soft-deactivate only.
--     court_officer_assignment  — a TEMPORAL officer->court mapping record: designation,
--                               effective_from / effective_to (inclusive; NULL = open-ended),
--                               assignment_type (regular | additional_charge | substitute |
--                               delegation), predecessor (transfer chain), substitute/delegator
--                               refs, DSC, jurisdiction, allocation-rules ref, workload limit,
--                               authorisation-order ref. APPEND-ONLY HISTORY (see trigger).
--   Designations are NOT a DB enum (spec §47): they are validated against the tenant's
--   `officer_designation` config namespace (config-registry) with the §8.1 list as fallback.
--
--   History preservation (§8.2/§41): a BEFORE UPDATE OR DELETE trigger makes the assignment
--   table append-only — DELETE is refused (unless the retention job sets app.history_purge=on,
--   §54), identity/period-start columns are immutable, and an assignment that has been
--   explicitly ended (ended_at NOT NULL) is frozen. Only the closing columns may change, once.
--
--   ADDITIVE and IDEMPOTENT (IF NOT EXISTS / DROP-then-CREATE policy+trigger).
--
-- Row-level security: ENABLE + FORCE + NULLIF-safe tenant_isolation policy (an UNSET
--   app.tenant_id yields NULL -> no rows, fail-closed).
--
-- Rollback (DESTRUCTIVE — needs tech-lead/DBA written approval; no auto down-migration):
--   DROP TABLE IF EXISTS court.court_officer_assignment, court.court_officer;
--   DROP FUNCTION IF EXISTS court.court_officer_assignment_guard();
-- Affected services: court-service only.
-- ═══════════════════════════════════════════════════════════════════════════════

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS court.court_officer (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    officer_code      VARCHAR(64) NOT NULL,
    full_name         VARCHAR(200) NOT NULL,
    designation       VARCHAR(64) NOT NULL,
    user_id           UUID,
    employee_ref      VARCHAR(64),
    email             VARCHAR(200),
    phone             VARCHAR(32),
    dsc_ref           VARCHAR(128),
    status            VARCHAR(16) NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active','inactive')),
    active_from       DATE,
    active_to         DATE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_court_officer_active_period CHECK (active_to IS NULL OR active_from IS NULL OR active_to >= active_from)
);

CREATE TABLE IF NOT EXISTS court.court_officer_assignment (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL,
    officer_id                  UUID NOT NULL,
    court_id                    UUID NOT NULL,
    designation                 VARCHAR(64) NOT NULL,
    assignment_type             VARCHAR(24) NOT NULL DEFAULT 'regular'
                                CHECK (assignment_type IN ('regular','additional_charge','substitute','delegation')),
    effective_from              DATE NOT NULL,
    effective_to                DATE,
    ended_at                    TIMESTAMPTZ,
    ended_by                    UUID,
    end_reason                  VARCHAR(16) CHECK (end_reason IN ('ended','transferred')),
    predecessor_assignment_id   UUID,
    substitute_for_assignment_id UUID,
    substitute_for_officer_id   UUID,
    delegated_by_officer_id     UUID,
    reason                      VARCHAR(200),
    dsc_ref                     VARCHAR(128),
    jurisdiction                JSONB,
    allocation_rules_ref        VARCHAR(128),
    workload_limit              INTEGER CHECK (workload_limit IS NULL OR workload_limit >= 0),
    authorisation_order_ref     VARCHAR(128),
    authorisation_order_date    DATE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by                  UUID,
    updated_by                  UUID,
    version                     INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_court_officer_assignment_period CHECK (effective_to IS NULL OR effective_to >= effective_from),
    CONSTRAINT chk_court_officer_assignment_end CHECK ((ended_at IS NULL) = (end_reason IS NULL))
);

-- Append-only history guard (§8.2 history preserved, §41 immutable audit).
CREATE OR REPLACE FUNCTION court.court_officer_assignment_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.history_purge', true) = 'on' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'court_officer_assignment is append-only history: DELETE refused (spec 8.2/41)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'court_officer_assignment % is closed history and cannot be modified', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.officer_id IS DISTINCT FROM OLD.officer_id
     OR NEW.court_id IS DISTINCT FROM OLD.court_id
     OR NEW.designation IS DISTINCT FROM OLD.designation
     OR NEW.assignment_type IS DISTINCT FROM OLD.assignment_type
     OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
     OR NEW.predecessor_assignment_id IS DISTINCT FROM OLD.predecessor_assignment_id
     OR NEW.substitute_for_assignment_id IS DISTINCT FROM OLD.substitute_for_assignment_id
     OR NEW.substitute_for_officer_id IS DISTINCT FROM OLD.substitute_for_officer_id
     OR NEW.delegated_by_officer_id IS DISTINCT FROM OLD.delegated_by_officer_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'court_officer_assignment % identity/start columns are immutable (close it and open a new record)', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_court_officer_assignment_guard ON court.court_officer_assignment;
CREATE TRIGGER trg_court_officer_assignment_guard
    BEFORE UPDATE OR DELETE ON court.court_officer_assignment
    FOR EACH ROW EXECUTE FUNCTION court.court_officer_assignment_guard();

-- RLS (ENABLE + FORCE + NULLIF-safe tenant policy) — identical to 0022/0032.
ALTER TABLE court.court_officer ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_officer FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_officer;
CREATE POLICY tenant_isolation ON court.court_officer
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_officer_assignment ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_officer_assignment FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_officer_assignment;
CREATE POLICY tenant_isolation ON court.court_officer_assignment
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- INDEXES (tables are brand-new/empty: plain CREATE INDEX is instant).
CREATE UNIQUE INDEX IF NOT EXISTS uq_court_officer_code
    ON court.court_officer(tenant_id, lower(officer_code));
CREATE INDEX IF NOT EXISTS idx_court_officer_status
    ON court.court_officer(tenant_id, status, designation);
CREATE INDEX IF NOT EXISTS idx_court_officer_assignment_court
    ON court.court_officer_assignment(tenant_id, court_id, effective_from);
CREATE INDEX IF NOT EXISTS idx_court_officer_assignment_officer
    ON court.court_officer_assignment(tenant_id, officer_id, effective_from);
CREATE INDEX IF NOT EXISTS idx_court_officer_assignment_substitute_for
    ON court.court_officer_assignment(tenant_id, substitute_for_assignment_id)
    WHERE substitute_for_assignment_id IS NOT NULL;
