-- ═══════════════════════════════════════════════════════════════════════════════
-- 0031 — Evidence integrity (§22 / §40 / §41 / §54): chain of custody, versions,
-- objections, legal hold, confidentiality/sealing, redaction reference, DSC.
--
-- ADDITIVE ONLY: four new court-schema tables + new nullable/defaulted columns on
-- court.evidence. Every new table is ENABLE + FORCE ROW LEVEL SECURITY with the
-- NULLIF-safe tenant policy copied from 0001 (unset app.tenant_id => no rows).
-- ═══════════════════════════════════════════════════════════════════════════════

-- ── 1. Additive columns on court.evidence ──────────────────────────────────────
ALTER TABLE court.evidence
    ADD COLUMN IF NOT EXISTS classification         VARCHAR(16) NOT NULL DEFAULT 'public',
    ADD COLUMN IF NOT EXISTS pre_seal_classification VARCHAR(16),
    ADD COLUMN IF NOT EXISTS sealed_by              UUID,
    ADD COLUMN IF NOT EXISTS sealed_at              TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS seal_reason            TEXT,
    ADD COLUMN IF NOT EXISTS current_version_no     INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS redacted_version_no    INTEGER,
    ADD COLUMN IF NOT EXISTS current_holder         VARCHAR(255),
    ADD COLUMN IF NOT EXISTS original_location      VARCHAR(512),
    ADD COLUMN IF NOT EXISTS dsc_signature          TEXT,
    ADD COLUMN IF NOT EXISTS dsc_signer_cn          VARCHAR(255),
    ADD COLUMN IF NOT EXISTS dsc_chain_trusted      BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS dsc_verified_at        TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS disposed_at            TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS disposed_by            UUID,
    ADD COLUMN IF NOT EXISTS disposal_reason        TEXT;

ALTER TABLE court.evidence DROP CONSTRAINT IF EXISTS evidence_classification_chk;
ALTER TABLE court.evidence ADD CONSTRAINT evidence_classification_chk
    CHECK (classification IN ('public','restricted','confidential','sealed'));

-- ── 2. Chain of custody — append-only, hash-chained ───────────────────────────
CREATE TABLE IF NOT EXISTS court.evidence_custody_event (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID NOT NULL,
    evidence_id  UUID NOT NULL,
    seq          INTEGER NOT NULL CHECK (seq >= 1),
    action       VARCHAR(24) NOT NULL,
    actor        UUID NOT NULL,
    from_holder  VARCHAR(255),
    to_holder    VARCHAR(255),
    note         TEXT,
    occurred_at  TIMESTAMPTZ NOT NULL,
    prev_hash    VARCHAR(64) NOT NULL,
    entry_hash   VARCHAR(64) NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    version      INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT evidence_custody_seq_uq UNIQUE (tenant_id, evidence_id, seq)
);

-- The custody log is append-only: UPDATE / DELETE are refused at the DB layer.
CREATE OR REPLACE FUNCTION court.evidence_custody_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'court.evidence_custody_event is append-only (% refused)', TG_OP
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS evidence_custody_append_only ON court.evidence_custody_event;
CREATE TRIGGER evidence_custody_append_only
    BEFORE UPDATE OR DELETE ON court.evidence_custody_event
    FOR EACH ROW EXECUTE FUNCTION court.evidence_custody_append_only();

-- ── 3. Evidence versions (original / amended / redacted) ──────────────────────
CREATE TABLE IF NOT EXISTS court.evidence_version (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID NOT NULL,
    evidence_id  UUID NOT NULL,
    version_no   INTEGER NOT NULL CHECK (version_no >= 1),
    kind         VARCHAR(16) NOT NULL CHECK (kind IN ('original','amended','redacted')),
    storage_ref  VARCHAR(512),
    content_hash VARCHAR(64),
    note         TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by   UUID,
    version      INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT evidence_version_no_uq UNIQUE (tenant_id, evidence_id, version_no)
);

-- ── 4. Objections ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS court.evidence_objection (
    id              UUID PRIMARY KEY,
    tenant_id       UUID NOT NULL,
    evidence_id     UUID NOT NULL,
    raised_by       UUID NOT NULL,
    raised_by_party UUID,
    grounds         TEXT NOT NULL,
    status          VARCHAR(16) NOT NULL DEFAULT 'raised'
                    CHECK (status IN ('raised','sustained','overruled')),
    decided_by      UUID,
    decided_at      TIMESTAMPTZ,
    decision_remarks TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by      UUID,
    updated_by      UUID,
    version         INTEGER NOT NULL DEFAULT 1
);

-- ── 5. Legal hold (evidence-level, or case-level when evidence_id IS NULL) ────
CREATE TABLE IF NOT EXISTS court.evidence_legal_hold (
    id             UUID PRIMARY KEY,
    tenant_id      UUID NOT NULL,
    case_id        UUID NOT NULL,
    evidence_id    UUID,
    reason         TEXT NOT NULL,
    status         VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active','released')),
    placed_by      UUID NOT NULL,
    placed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    released_by    UUID,
    released_at    TIMESTAMPTZ,
    release_reason TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by     UUID,
    updated_by     UUID,
    version        INTEGER NOT NULL DEFAULT 1
);

-- ── RLS (copied from 0001) ────────────────────────────────────────────────────
ALTER TABLE court.evidence_custody_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.evidence_custody_event FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.evidence_custody_event;
CREATE POLICY tenant_isolation ON court.evidence_custody_event
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.evidence_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.evidence_version FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.evidence_version;
CREATE POLICY tenant_isolation ON court.evidence_version
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.evidence_objection ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.evidence_objection FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.evidence_objection;
CREATE POLICY tenant_isolation ON court.evidence_objection
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.evidence_legal_hold ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.evidence_legal_hold FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.evidence_legal_hold;
CREATE POLICY tenant_isolation ON court.evidence_legal_hold
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- ── Indexes ───────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_evidence_custody_evidence
    ON court.evidence_custody_event(tenant_id, evidence_id, seq);
CREATE INDEX IF NOT EXISTS idx_evidence_version_evidence
    ON court.evidence_version(tenant_id, evidence_id);
CREATE INDEX IF NOT EXISTS idx_evidence_objection_evidence
    ON court.evidence_objection(tenant_id, evidence_id, status);
CREATE INDEX IF NOT EXISTS idx_evidence_hold_active_evidence
    ON court.evidence_legal_hold(tenant_id, evidence_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_evidence_hold_active_case
    ON court.evidence_legal_hold(tenant_id, case_id) WHERE status = 'active';
