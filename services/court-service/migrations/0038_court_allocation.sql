-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 0038_court_allocation.sql
-- Service:   court-service (gateway /api/v1/courts) — DB civitas_court
--
-- Purpose:
--   Case Allocation (spec §16, audit §41, data model §44 `case_allocation`, rules §47).
--   FIVE tables, all tenant-scoped + FORCE-RLS (pattern copied from 0032):
--     court_case_allocation   — the allocation of a case to a court/bench/officer (ids only).
--                        At most ONE active (pending_approval|allocated) row per case.
--     court_allocation_decision — IMMUTABLE, append-only decision log: method, inputs considered,
--                        per-candidate evaluation, random seed / draw / round-robin sequence,
--                        chosen result, who/when, and a SHA-256 hash chained to the case's
--                        previous decision (tamper-evident; UPDATE/DELETE refused by trigger).
--     court_allocation_sequence — round-robin pool counters (logged into each decision).
--     court_allocation_recusal  — an officer recusing from a case (append-only fact).
--     court_conflict_rule     — standing conflict-of-interest rule (officer vs case/party/advocate).
--   Officers, courts, benches, cases, parties, advocates are referenced by ID ONLY (no FKs;
--   loose coupling with the court-officer / registry modules). No money columns — pecuniary
--   value bands live in the decision's logged inputs as BigInt-paise strings.
--
--   ADDITIVE and IDEMPOTENT (IF NOT EXISTS / DROP-then-CREATE policy + trigger).
--
-- Row-level security: ENABLE + FORCE + NULLIF-safe tenant_isolation policy (an UNSET
--   app.tenant_id yields NULL → no rows, fail-closed).
--
-- Rollback (DESTRUCTIVE — needs tech-lead/DBA written approval; no auto down-migration):
--   DROP TABLE IF EXISTS court.court_conflict_rule, court.court_allocation_recusal,
--     court.court_allocation_sequence, court.court_allocation_decision, court.court_case_allocation;
--   DROP FUNCTION IF EXISTS court.allocation_decision_append_only();
-- Affected services: court-service only.
-- ═══════════════════════════════════════════════════════════════════════════════

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS court.court_case_allocation (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    case_id           UUID NOT NULL,
    method            VARCHAR(32) NOT NULL,
    status            VARCHAR(20) NOT NULL DEFAULT 'allocated'
                      CHECK (status IN ('pending_approval','allocated','superseded','rejected')),
    court_id          UUID,
    bench_id          UUID,
    officer_id        UUID NOT NULL,
    allocated_by      UUID,
    allocated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    approved_by       UUID,
    approved_at       TIMESTAMPTZ,
    supersedes_id     UUID,
    superseded_reason VARCHAR(16) CHECK (superseded_reason IN ('transferred','recused')),
    order_ref         VARCHAR(200),
    reason            TEXT,
    last_decision_id  UUID,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS court.court_allocation_decision (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    case_id           UUID NOT NULL,
    allocation_id     UUID NOT NULL,
    case_seq          INTEGER NOT NULL CHECK (case_seq >= 1),
    kind              VARCHAR(12) NOT NULL
                      CHECK (kind IN ('allocate','propose','approve','reject','transfer','reallocate')),
    method            VARCHAR(32) NOT NULL,
    inputs            JSONB NOT NULL,
    evaluation        JSONB NOT NULL DEFAULT '[]'::jsonb,
    seed              VARCHAR(64),
    draw_index        INTEGER,
    draw_digest       VARCHAR(64),
    sequence_value    BIGINT,
    chosen_officer_id UUID,
    chosen_court_id   UUID,
    chosen_bench_id   UUID,
    rationale         TEXT NOT NULL,
    decided_by        UUID NOT NULL,
    decided_at        TIMESTAMPTZ NOT NULL,
    prev_hash         VARCHAR(64) NOT NULL,
    decision_hash     VARCHAR(64) NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_allocation_decision_case_seq UNIQUE (tenant_id, case_id, case_seq)
);

-- §41: the allocation trail is immutable — UPDATE / DELETE are refused at the DB layer.
CREATE OR REPLACE FUNCTION court.allocation_decision_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'court.court_allocation_decision is append-only (% refused)', TG_OP
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS allocation_decision_append_only ON court.court_allocation_decision;
CREATE TRIGGER allocation_decision_append_only
    BEFORE UPDATE OR DELETE ON court.court_allocation_decision
    FOR EACH ROW EXECUTE FUNCTION court.allocation_decision_append_only();

CREATE TABLE IF NOT EXISTS court.court_allocation_sequence (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   UUID NOT NULL,
    pool_key    VARCHAR(200) NOT NULL,
    counter     BIGINT NOT NULL DEFAULT 0 CHECK (counter >= 0),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_allocation_sequence_pool UNIQUE (tenant_id, pool_key)
);

CREATE TABLE IF NOT EXISTS court.court_allocation_recusal (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    case_id           UUID NOT NULL,
    allocation_id     UUID NOT NULL,
    officer_id        UUID NOT NULL,
    reason            TEXT NOT NULL,
    declared_by       UUID NOT NULL,
    declared_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    reallocation_id   UUID,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS court.court_conflict_rule (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    officer_id        UUID NOT NULL,
    subject_kind      VARCHAR(12) NOT NULL CHECK (subject_kind IN ('case','party','advocate')),
    subject_ref       UUID NOT NULL,
    reason            TEXT NOT NULL,
    active            BOOLEAN NOT NULL DEFAULT true,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1
);

-- RLS (ENABLE + FORCE + NULLIF-safe tenant policy) — identical to 0032.
ALTER TABLE court.court_case_allocation ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_case_allocation FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_case_allocation;
CREATE POLICY tenant_isolation ON court.court_case_allocation
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_allocation_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_allocation_decision FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_allocation_decision;
CREATE POLICY tenant_isolation ON court.court_allocation_decision
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_allocation_sequence ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_allocation_sequence FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_allocation_sequence;
CREATE POLICY tenant_isolation ON court.court_allocation_sequence
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_allocation_recusal ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_allocation_recusal FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_allocation_recusal;
CREATE POLICY tenant_isolation ON court.court_allocation_recusal
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_conflict_rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_conflict_rule FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_conflict_rule;
CREATE POLICY tenant_isolation ON court.court_conflict_rule
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- INDEXES (tables are brand-new/empty: plain CREATE INDEX is instant).
-- One ACTIVE allocation per case.
CREATE UNIQUE INDEX IF NOT EXISTS uq_case_allocation_active
    ON court.court_case_allocation(tenant_id, case_id) WHERE status IN ('pending_approval','allocated');
CREATE INDEX IF NOT EXISTS idx_case_allocation_case
    ON court.court_case_allocation(tenant_id, case_id, allocated_at);
CREATE INDEX IF NOT EXISTS idx_case_allocation_officer
    ON court.court_case_allocation(tenant_id, officer_id, status);
CREATE INDEX IF NOT EXISTS idx_allocation_decision_allocation
    ON court.court_allocation_decision(tenant_id, allocation_id, case_seq);
CREATE INDEX IF NOT EXISTS idx_allocation_recusal_case
    ON court.court_allocation_recusal(tenant_id, case_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_conflict_rule_subject
    ON court.court_conflict_rule(tenant_id, officer_id, subject_kind, subject_ref);
CREATE INDEX IF NOT EXISTS idx_conflict_rule_officer
    ON court.court_conflict_rule(tenant_id, officer_id) WHERE active;
