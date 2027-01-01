-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 0032_court_working_calendar.sql
-- Service:   court-service (gateway /api/v1/courts) — DB civitas_court
--
-- Purpose:
--   Working Calendar master (spec §7 court master "working calendar", §17.4 holiday
--   calendar in scheduling, §18 hearing calendar, §47 externalised rules). THREE tables,
--   all tenant-scoped + FORCE-RLS (pattern copied from 0022):
--     court_working_calendar_config — weekly-off weekday set (0=Sunday..6=Saturday, default
--                          Sat/Sun but CONFIGURABLE) + a rollover_enabled switch. One row per
--                          (tenant, court); court_id NULL = the tenant default.
--     court_holiday      — a dated holiday (national/state/court scope, optionally recurring
--                          every year on the same month-day). court_id NULL = tenant default.
--     court_vacation     — an inclusive start..end vacation range (summer/winter vacation).
--                          court_id NULL = tenant default.
--   Resolution per court: court-specific weekly-off config → tenant default; holidays and
--   vacations are the UNION of the court's own rows and the tenant-default rows.
--   Consumed by limitation-sla to roll a statutory due date to the next working day
--   (Limitation Act s.4 / General Clauses Act s.10). Every mutable table carries the
--   optimistic-lock `version`. No money columns.
--
--   ADDITIVE and IDEMPOTENT (IF NOT EXISTS / DROP-then-CREATE policy).
--
-- Row-level security: ENABLE + FORCE + NULLIF-safe tenant_isolation policy (an UNSET
--   app.tenant_id yields NULL → no rows, fail-closed).
--
-- Rollback (DESTRUCTIVE — needs tech-lead/DBA written approval; no auto down-migration):
--   DROP TABLE IF EXISTS court.court_vacation, court.court_holiday, court.court_working_calendar_config;
-- Affected services: court-service only.
-- ═══════════════════════════════════════════════════════════════════════════════

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS court.court_working_calendar_config (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    court_id          UUID,
    weekly_off_days   INTEGER[] NOT NULL DEFAULT ARRAY[0,6],
    rollover_enabled  BOOLEAN NOT NULL DEFAULT true,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_wcal_weekly_off CHECK (weekly_off_days <@ ARRAY[0,1,2,3,4,5,6] AND cardinality(weekly_off_days) <= 6)
);

CREATE TABLE IF NOT EXISTS court.court_holiday (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    court_id          UUID,
    holiday_date      DATE NOT NULL,
    name              VARCHAR(200) NOT NULL,
    scope             VARCHAR(16) NOT NULL DEFAULT 'national'
                      CHECK (scope IN ('national','state','court')),
    recurring_annual  BOOLEAN NOT NULL DEFAULT false,
    active            BOOLEAN NOT NULL DEFAULT true,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS court.court_vacation (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    court_id          UUID,
    name              VARCHAR(200) NOT NULL,
    start_date        DATE NOT NULL,
    end_date          DATE NOT NULL,
    active            BOOLEAN NOT NULL DEFAULT true,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_court_vacation_range CHECK (end_date >= start_date)
);

-- RLS (ENABLE + FORCE + NULLIF-safe tenant policy) — identical to 0022.
ALTER TABLE court.court_working_calendar_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_working_calendar_config FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_working_calendar_config;
CREATE POLICY tenant_isolation ON court.court_working_calendar_config
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_holiday ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_holiday FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_holiday;
CREATE POLICY tenant_isolation ON court.court_holiday
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_vacation ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_vacation FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_vacation;
CREATE POLICY tenant_isolation ON court.court_vacation
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- INDEXES (tables are brand-new/empty: plain CREATE INDEX is instant).
-- One config row per (tenant, court); NULL court = the tenant default.
CREATE UNIQUE INDEX IF NOT EXISTS uq_wcal_config_tenant_court
    ON court.court_working_calendar_config(tenant_id, COALESCE(court_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_court_holiday_lookup
    ON court.court_holiday(tenant_id, court_id, holiday_date);
CREATE INDEX IF NOT EXISTS idx_court_vacation_lookup
    ON court.court_vacation(tenant_id, court_id, start_date);
