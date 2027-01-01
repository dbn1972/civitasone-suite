-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 0034_court_room.sql
-- Service:   court-service (gateway /api/v1/courts) — DB civitas_court
--
-- Purpose:
--   Court-room master (spec §7 court master "room", §17.2 cause-list item "court room",
--   §18 hearing calendar "by room", §44 `court_room` aggregate, §47 nothing hardcoded).
--   TWO tables, both tenant-scoped + FORCE-RLS (pattern copied from 0032/0022):
--     court_room          — one room of a court: code, name, seating/participant capacity,
--                           room type (physical | virtual | hybrid), building/floor/location,
--                           VC-enabled flag, facilities (jsonb), lifecycle status
--                           (active | under_maintenance | decommissioned) and optional
--                           daily operating hours (opening_time/closing_time, IST wall-clock).
--     court_room_blackout — a maintenance/renovation/event window during which the room cannot
--                           be used (timestamptz range; the API also accepts whole-day ranges).
--   An availability query (status + operating hours + blackout windows) is computed by the
--   pure domain from these rows. Wiring rooms into cause-list slot allocation and the hearing
--   calendar, and double-booking detection across hearings, are OUT OF SCOPE (later waves).
--   Every mutable table carries the optimistic-lock `version`. No money columns.
--
--   ADDITIVE and IDEMPOTENT (IF NOT EXISTS / DROP-then-CREATE policy).
--
-- Row-level security: ENABLE + FORCE + NULLIF-safe tenant_isolation policy (an UNSET
--   app.tenant_id yields NULL → no rows, fail-closed).
--
-- Rollback (DESTRUCTIVE — needs tech-lead/DBA written approval; no auto down-migration):
--   DROP TABLE IF EXISTS court.court_room_blackout, court.court_room;
-- Affected services: court-service only.
-- ═══════════════════════════════════════════════════════════════════════════════

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS court.court_room (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     UUID NOT NULL,
    court_id      UUID NOT NULL REFERENCES court.courts(id),
    room_code     VARCHAR(32) NOT NULL,
    name          VARCHAR(200) NOT NULL,
    room_type     VARCHAR(16) NOT NULL DEFAULT 'physical'
                  CHECK (room_type IN ('physical','virtual','hybrid')),
    capacity      INTEGER NOT NULL CHECK (capacity > 0 AND capacity <= 100000),
    building      VARCHAR(200),
    floor         VARCHAR(32),
    location      TEXT,
    vc_enabled    BOOLEAN NOT NULL DEFAULT false,
    facilities    JSONB NOT NULL DEFAULT '{}'::jsonb,
    status        VARCHAR(20) NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active','under_maintenance','decommissioned')),
    opening_time  TIME,
    closing_time  TIME,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by    UUID,
    updated_by    UUID,
    version       INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_court_room_hours CHECK (
        (opening_time IS NULL AND closing_time IS NULL)
        OR (opening_time IS NOT NULL AND closing_time IS NOT NULL AND closing_time > opening_time)),
    CONSTRAINT chk_court_room_vc CHECK (room_type = 'physical' OR vc_enabled)
);

CREATE TABLE IF NOT EXISTS court.court_room_blackout (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     UUID NOT NULL,
    room_id       UUID NOT NULL REFERENCES court.court_room(id),
    kind          VARCHAR(16) NOT NULL DEFAULT 'maintenance'
                  CHECK (kind IN ('maintenance','renovation','event','other')),
    reason        VARCHAR(500) NOT NULL,
    start_at      TIMESTAMPTZ NOT NULL,
    end_at        TIMESTAMPTZ NOT NULL,
    active        BOOLEAN NOT NULL DEFAULT true,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by    UUID,
    updated_by    UUID,
    version       INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_court_room_blackout_range CHECK (end_at > start_at)
);

-- RLS (ENABLE + FORCE + NULLIF-safe tenant policy) — identical to 0032/0022.
ALTER TABLE court.court_room ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_room FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_room;
CREATE POLICY tenant_isolation ON court.court_room
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_room_blackout ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_room_blackout FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_room_blackout;
CREATE POLICY tenant_isolation ON court.court_room_blackout
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- INDEXES (tables are brand-new/empty: plain CREATE INDEX is instant).
-- Room code is unique per (tenant, court), case-insensitively.
CREATE UNIQUE INDEX IF NOT EXISTS uq_court_room_code
    ON court.court_room(tenant_id, court_id, lower(room_code));
CREATE INDEX IF NOT EXISTS idx_court_room_court
    ON court.court_room(tenant_id, court_id, status);
CREATE INDEX IF NOT EXISTS idx_court_room_blackout_lookup
    ON court.court_room_blackout(tenant_id, room_id, start_at);
