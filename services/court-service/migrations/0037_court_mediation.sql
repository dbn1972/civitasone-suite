-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 0037_court_mediation.sql
-- Service:   court-service (gateway /api/v1/courts) — DB civitas_court
--
-- Purpose:
--   Mediation & Settlement (spec §29; privacy §40; audit §41). FOUR tables, all tenant-scoped
--   + FORCE-RLS (pattern copied from 0032):
--     court_mediation          — the referral + lifecycle aggregate: case ref, referred-by, date,
--                          reason, mode; mediator reference (BY ID ONLY — court officer or
--                          external mediator record; no FK, loosely coupled); outcome (settlement
--                          summary + optional BigInt-PAISE amount / failure reason CODE); Lok-Adalat
--                          / settlement-camp reference (by reference); compromise-decree hand-off
--                          timestamp (the order module creates the decree — never this service).
--     court_mediation_consent  — per-party consent (consented|declined) + date. Party BY ID.
--     court_mediation_session  — scheduled/held sessions: date, mode (physical|virtual),
--                          attendance (party ids), controlled-vocabulary outcome. NO free text here:
--                          this table is readable by the bench, so it cannot carry mediation content.
--     court_mediation_note     — CONFIDENTIAL mediator notes (mediation privilege). The body is
--                          stored ENCRYPTED (body_enc, field-level AES-GCM at the command layer, so the
--                          plaintext never transits the queue/DLQ/outbox). RLS still applies (tenant
--                          isolation); the EXTRA confidentiality — the adjudicating bench/judge must
--                          NOT read notes — is an APPLICATION-LAYER role gate on the note-read route
--                          (see src/modules/court-mediation/domain.ts decideNotesAccess). Append-only.
--   Money: settlement_amount_minor is BigInt PAISE. Every mutable table carries the optimistic-lock
--   `version`.
--
--   ADDITIVE and IDEMPOTENT (IF NOT EXISTS / DROP-then-CREATE policy).
--
-- Row-level security: ENABLE + FORCE + NULLIF-safe tenant_isolation policy (an UNSET
--   app.tenant_id yields NULL → no rows, fail-closed).
--
-- Rollback (DESTRUCTIVE — needs tech-lead/DBA written approval; no auto down-migration):
--   DROP TABLE IF EXISTS court.court_mediation_note, court.court_mediation_session,
--                        court.court_mediation_consent, court.court_mediation;
-- Affected services: court-service only.
-- ═══════════════════════════════════════════════════════════════════════════════

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS court.court_mediation (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               UUID NOT NULL,
    case_id                 UUID NOT NULL,
    referred_by             UUID NOT NULL,
    referral_date           DATE NOT NULL,
    referral_reason         VARCHAR(1000) NOT NULL,
    referral_mode           VARCHAR(24) NOT NULL DEFAULT 'court_referred'
                            CHECK (referral_mode IN ('court_referred','party_request','pre_litigation','lok_adalat')),
    status                  VARCHAR(24) NOT NULL DEFAULT 'referred'
                            CHECK (status IN ('referred','mediator_assigned','in_session','settled','failed','returned_to_court','compromise_referred')),
    mediator_ref_type       VARCHAR(20)
                            CHECK (mediator_ref_type IS NULL OR mediator_ref_type IN ('court_officer','external_mediator')),
    mediator_ref_id         UUID,
    mediator_actor_id       UUID,
    mediator_name           VARCHAR(200),
    mediator_assigned_at    TIMESTAMPTZ,
    settlement_summary      VARCHAR(2000),
    settlement_amount_minor BIGINT,
    settlement_date         DATE,
    failure_reason_code     VARCHAR(32),
    outcome_recorded_at     TIMESTAMPTZ,
    lok_adalat_ref          VARCHAR(100),
    compromise_referred_at  TIMESTAMPTZ,
    returned_at             TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by              UUID,
    updated_by              UUID,
    version                 INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_mediation_amount_nonneg CHECK (settlement_amount_minor IS NULL OR settlement_amount_minor >= 0),
    CONSTRAINT chk_mediation_failure_code CHECK (failure_reason_code IS NULL OR failure_reason_code IN
        ('party_declined','non_appearance','no_consensus','mediator_recused','other'))
);

CREATE TABLE IF NOT EXISTS court.court_mediation_consent (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    mediation_id      UUID NOT NULL,
    party_id          UUID NOT NULL,
    party_actor_id    UUID,
    decision          VARCHAR(12) NOT NULL CHECK (decision IN ('consented','declined')),
    decided_on        DATE NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS court.court_mediation_session (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          UUID NOT NULL,
    mediation_id       UUID NOT NULL,
    session_no         INTEGER NOT NULL,
    session_date       DATE NOT NULL,
    mode               VARCHAR(10) NOT NULL CHECK (mode IN ('physical','virtual')),
    location_ref       VARCHAR(200),
    status             VARCHAR(12) NOT NULL DEFAULT 'scheduled'
                       CHECK (status IN ('scheduled','held','cancelled','no_show')),
    attended_party_ids UUID[] NOT NULL DEFAULT ARRAY[]::uuid[],
    mediator_attended  BOOLEAN NOT NULL DEFAULT false,
    outcome            VARCHAR(12) CHECK (outcome IS NULL OR outcome IN ('continued','adjourned','settled','impasse')),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by         UUID,
    updated_by         UUID,
    version            INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_mediation_session_outcome CHECK (outcome IS NULL OR status = 'held')
);

CREATE TABLE IF NOT EXISTS court.court_mediation_note (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    mediation_id      UUID NOT NULL,
    session_id        UUID,
    author_actor_id   UUID NOT NULL,
    visibility        VARCHAR(20) NOT NULL DEFAULT 'mediator_only'
                      CHECK (visibility IN ('mediator_only','shared_with_parties')),
    body_enc          TEXT NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1
);

-- RLS (ENABLE + FORCE + NULLIF-safe tenant policy) — identical to 0032.
ALTER TABLE court.court_mediation ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_mediation FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_mediation;
CREATE POLICY tenant_isolation ON court.court_mediation
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_mediation_consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_mediation_consent FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_mediation_consent;
CREATE POLICY tenant_isolation ON court.court_mediation_consent
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_mediation_session ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_mediation_session FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_mediation_session;
CREATE POLICY tenant_isolation ON court.court_mediation_session
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_mediation_note ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_mediation_note FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_mediation_note;
CREATE POLICY tenant_isolation ON court.court_mediation_note
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- INDEXES (tables are brand-new/empty: plain CREATE INDEX is instant).
CREATE INDEX IF NOT EXISTS idx_court_mediation_case ON court.court_mediation(tenant_id, case_id, created_at);
-- At most ONE open (non-terminal) mediation per case.
CREATE UNIQUE INDEX IF NOT EXISTS uq_court_mediation_open_per_case
    ON court.court_mediation(tenant_id, case_id) WHERE status IN ('referred','mediator_assigned','in_session');
CREATE UNIQUE INDEX IF NOT EXISTS uq_court_mediation_consent_party
    ON court.court_mediation_consent(tenant_id, mediation_id, party_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_court_mediation_session_no
    ON court.court_mediation_session(tenant_id, mediation_id, session_no);
CREATE INDEX IF NOT EXISTS idx_court_mediation_note_med
    ON court.court_mediation_note(tenant_id, mediation_id, created_at);
