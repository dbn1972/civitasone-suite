-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 0022_court_limitation_sla.sql
-- Service:   court-service (gateway /api/v1/courts) — DB civitas_court
--
-- Purpose:
--   Limitation & SLA engine (spec §9.4, §11, §13, §20, §24, §25.1, §45, §47).
--   FOUR tables, all tenant-scoped + FORCE-RLS (pattern copied from 0001/0008):
--     limitation_clock   — a per-case (optionally per-appeal) statutory limitation
--                          clock: trigger_kind + trigger_date + period_days (a
--                          SNAPSHOT of the §47 limitation_period config at compute
--                          time) → due_date; status running|expired|condoned|waived.
--     delay_condonation  — an application to condone delay + its maker-checker
--                          decision (status filed|approved|rejected; decided_by is
--                          enforced != requested_by in the consumer).
--     sla_tracker        — a per-case SLA (default kind 'disposal'): started_on,
--                          sla_days snapshot, pause accrual (paused_total_days +
--                          paused_since), target_date, status running|paused|met|breached.
--                          cases.target_disposal_date (0009) is kept as the SUMMARY
--                          column and is written from sla_tracker.target_date.
--     reserved_order     — a judgment reserved for pronouncement, with the expected
--                          pronouncement date derived from the §47 reserved-order
--                          statutory limit; status reserved|pronounced|overdue|extended|cancelled.
--   Every mutable table carries the optimistic-lock `version`. No money columns.
--
--   ADDITIVE and IDEMPOTENT (IF NOT EXISTS / DROP-then-CREATE policy).
--
-- Row-level security: ENABLE + FORCE + NULLIF-safe tenant_isolation policy (an UNSET
--   app.tenant_id yields NULL → no rows, fail-closed); USING also governs WITH CHECK.
--
-- Rollback (DESTRUCTIVE — needs tech-lead/DBA written approval; no auto down-migration):
--   DROP TABLE IF EXISTS court.reserved_order, court.sla_tracker,
--                        court.delay_condonation, court.limitation_clock;
-- Affected services: court-service only.
-- ═══════════════════════════════════════════════════════════════════════════════

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS court.limitation_clock (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    case_id           UUID NOT NULL,
    appeal_id         UUID,
    trigger_kind      VARCHAR(48) NOT NULL,
    trigger_date      DATE NOT NULL,
    period_days       INTEGER NOT NULL CHECK (period_days >= 0),
    original_due_date DATE NOT NULL,
    due_date          DATE NOT NULL,
    status            VARCHAR(16) NOT NULL DEFAULT 'running'
                      CHECK (status IN ('running','expired','condoned','waived')),
    condonation_ref   UUID,
    expiring_notified_on DATE,
    expired_on        DATE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS court.delay_condonation (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID NOT NULL,
    clock_id        UUID NOT NULL,
    case_id         UUID NOT NULL,
    appeal_id       UUID,
    reason          TEXT NOT NULL,
    days_sought     INTEGER NOT NULL CHECK (days_sought > 0),
    requested_by    UUID NOT NULL,
    status          VARCHAR(16) NOT NULL DEFAULT 'filed'
                    CHECK (status IN ('filed','approved','rejected')),
    decided_by      UUID,
    decided_at      TIMESTAMPTZ,
    granted_days    INTEGER CHECK (granted_days IS NULL OR granted_days >= 0),
    waived          BOOLEAN NOT NULL DEFAULT false,
    new_due_date    DATE,
    decision_remarks TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by      UUID,
    updated_by      UUID,
    version         INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS court.sla_tracker (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          UUID NOT NULL,
    case_id            UUID NOT NULL,
    sla_kind           VARCHAR(32) NOT NULL DEFAULT 'disposal',
    started_on         DATE NOT NULL,
    sla_days           INTEGER NOT NULL CHECK (sla_days > 0),
    target_date        DATE NOT NULL,
    paused_total_days  INTEGER NOT NULL DEFAULT 0 CHECK (paused_total_days >= 0),
    paused_since       DATE,
    pause_reason       TEXT,
    status             VARCHAR(16) NOT NULL DEFAULT 'running'
                       CHECK (status IN ('running','paused','met','breached')),
    completed_on       DATE,
    breached_on        DATE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by         UUID,
    updated_by         UUID,
    version            INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS court.reserved_order (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL,
    case_id                     UUID NOT NULL,
    order_id                    UUID,
    reserved_on                 DATE NOT NULL,
    max_days                    INTEGER NOT NULL CHECK (max_days > 0),
    original_expected_date      DATE NOT NULL,
    expected_pronouncement_date DATE NOT NULL,
    status                      VARCHAR(16) NOT NULL DEFAULT 'reserved'
                                CHECK (status IN ('reserved','pronounced','overdue','extended','cancelled')),
    extension_ref               TEXT,
    pronounced_on               DATE,
    overdue_notified_on         DATE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by                  UUID,
    updated_by                  UUID,
    version                     INTEGER NOT NULL DEFAULT 1
);

-- RLS (ENABLE + FORCE + NULLIF-safe tenant policy) — identical to 0001/0008.
ALTER TABLE court.limitation_clock ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.limitation_clock FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.limitation_clock;
CREATE POLICY tenant_isolation ON court.limitation_clock
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.delay_condonation ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.delay_condonation FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.delay_condonation;
CREATE POLICY tenant_isolation ON court.delay_condonation
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.sla_tracker ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.sla_tracker FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.sla_tracker;
CREATE POLICY tenant_isolation ON court.sla_tracker
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.reserved_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.reserved_order FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.reserved_order;
CREATE POLICY tenant_isolation ON court.reserved_order
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- INDEXES (tables are brand-new/empty: plain CREATE INDEX is instant).
CREATE UNIQUE INDEX IF NOT EXISTS uq_limitation_clock_case_kind
    ON court.limitation_clock(tenant_id, case_id, trigger_kind);
CREATE INDEX IF NOT EXISTS idx_limitation_clock_sweep
    ON court.limitation_clock(tenant_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_delay_condonation_clock
    ON court.delay_condonation(tenant_id, clock_id, status);
CREATE INDEX IF NOT EXISTS idx_delay_condonation_case
    ON court.delay_condonation(tenant_id, case_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sla_tracker_case_kind
    ON court.sla_tracker(tenant_id, case_id, sla_kind);
CREATE INDEX IF NOT EXISTS idx_sla_tracker_sweep
    ON court.sla_tracker(tenant_id, status, target_date);
-- One OPEN reservation per case.
CREATE UNIQUE INDEX IF NOT EXISTS uq_reserved_order_open_case
    ON court.reserved_order(tenant_id, case_id)
    WHERE status IN ('reserved','overdue','extended');
CREATE INDEX IF NOT EXISTS idx_reserved_order_sweep
    ON court.reserved_order(tenant_id, status, expected_pronouncement_date);
