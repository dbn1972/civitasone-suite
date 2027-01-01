-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 0035_court_adjournment.sql
-- Service:   court-service (gateway /api/v1/courts) — DB civitas_court
--
-- Purpose:
--   Adjournment Management (spec §20; §19 hearing, §11 Adjourned state, §47 config-driven
--   vocabulary/limits). ONE tenant-scoped + FORCE-RLS table (pattern copied from 0032):
--     adjournment — one request to adjourn a hearing: case + hearing refs, requested-by kind
--                   (litigant/advocate/administrative/court — §47-configurable), reason,
--                   supporting document, previous-adjournment count (snapshot), delay
--                   attribution, request date, approval/rejection (maker-checker) with
--                   approver + decision date, COST IMPOSED (BIGINT paise, never float),
--                   next hearing date, officer remarks, the recorded SLA & limitation
--                   IMPACT (read-only snapshot of the disposal SLA target / nearest
--                   limitation due date — this table NEVER mutates those clocks), and the
--                   computed alert flags (producer-side only).
--   Relationship to hearing: court.hearings keeps its lightweight adjourn act
--   (status='adjourned' + adjournment_reason); this table is the §20 management record
--   that REFERENCES a hearing and does not alter it.
--   Money: cost_imposed_minor BIGINT paise (suite convention). Optimistic-lock `version`.
--
--   ADDITIVE and IDEMPOTENT (IF NOT EXISTS / DROP-then-CREATE policy).
--
-- Row-level security: ENABLE + FORCE + NULLIF-safe tenant_isolation policy (an UNSET
--   app.tenant_id yields NULL → no rows, fail-closed).
--
-- Rollback (DESTRUCTIVE — needs tech-lead/DBA written approval; no auto down-migration):
--   DROP TABLE IF EXISTS court.adjournment;
-- Affected services: court-service only.
-- ═══════════════════════════════════════════════════════════════════════════════

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS court.adjournment (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                   UUID NOT NULL,
    case_id                     UUID NOT NULL REFERENCES court.cases(id),
    hearing_id                  UUID NOT NULL REFERENCES court.hearings(id),
    hearing_date                DATE,
    requested_by_kind           VARCHAR(32) NOT NULL,
    requesting_party_id         UUID,
    requested_by_actor          UUID NOT NULL,
    reason                      TEXT NOT NULL,
    supporting_doc_ref          TEXT,
    delay_attribution           VARCHAR(16) NOT NULL
                                CHECK (delay_attribution IN ('court','party','advocate','administrative')),
    previous_adjournment_count  INTEGER NOT NULL DEFAULT 0 CHECK (previous_adjournment_count >= 0),
    request_date                DATE NOT NULL,
    status                      VARCHAR(16) NOT NULL DEFAULT 'requested'
                                CHECK (status IN ('requested','approved','rejected')),
    decided_by                  UUID,
    decided_at                  TIMESTAMPTZ,
    cost_imposed_minor          BIGINT NOT NULL DEFAULT 0 CHECK (cost_imposed_minor >= 0),
    next_hearing_date           DATE,
    officer_remarks             TEXT,
    delay_days                  INTEGER CHECK (delay_days IS NULL OR delay_days >= 0),
    sla_target_date             DATE,
    sla_breach_projected        BOOLEAN NOT NULL DEFAULT false,
    limitation_due_date         DATE,
    limitation_at_risk          BOOLEAN NOT NULL DEFAULT false,
    alert_flags                 TEXT[] NOT NULL DEFAULT '{}',
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by                  UUID,
    updated_by                  UUID,
    version                     INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_adjournment_approved_next_date CHECK (status <> 'approved' OR next_hearing_date IS NOT NULL),
    CONSTRAINT chk_adjournment_rejected_no_cost   CHECK (status <> 'rejected' OR cost_imposed_minor = 0),
    CONSTRAINT chk_adjournment_decided            CHECK (status = 'requested' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL))
);

-- RLS (ENABLE + FORCE + NULLIF-safe tenant policy) — identical to 0032.
ALTER TABLE court.adjournment ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.adjournment FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.adjournment;
CREATE POLICY tenant_isolation ON court.adjournment
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- INDEXES (brand-new/empty table: plain CREATE INDEX is instant).
CREATE INDEX IF NOT EXISTS idx_adjournment_case
    ON court.adjournment(tenant_id, case_id, request_date);
CREATE INDEX IF NOT EXISTS idx_adjournment_hearing
    ON court.adjournment(tenant_id, hearing_id);
CREATE INDEX IF NOT EXISTS idx_adjournment_status
    ON court.adjournment(tenant_id, status, request_date);
-- At most ONE undecided request per hearing (a second concurrent request is a duplicate).
CREATE UNIQUE INDEX IF NOT EXISTS uq_adjournment_open_per_hearing
    ON court.adjournment(tenant_id, hearing_id) WHERE status = 'requested';
