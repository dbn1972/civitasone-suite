-- ═══════════════════════════════════════════════════════════════════════════════
-- Migration: 0036_court_fee.sql
-- Service:   court-service (gateway /api/v1/courts) — DB civitas_court
--
-- Purpose:
--   Court Fee Management (spec §31; §12 filing fee, §13.1 scrutiny fee check, §30 copy fee,
--   §47 externalised fee rules). ALL MONEY IS BIGINT PAISE (spec §31) — every *_minor column
--   is a whole-paise integer; there is NO float / numeric money column anywhere. FIVE tables,
--   all tenant-scoped + FORCE-RLS (pattern copied from 0032):
--     court_fee_schedule       — config-driven, effective-dated fee rate per (fee_type, case_type,
--                                court, action); NULL dimension = wildcard. calc_method flat |
--                                per_unit | ad_valorem (rate in basis points of claim value).
--     court_fee_assessment     — the fee due for one filing/action: gross, exemption, waiver, net,
--                                paid, refunded (paise) + the computed breakdown (jsonb, paise as strings).
--     court_fee_adjustment     — maker-checker request → decision for an EXEMPTION, WAIVER or REFUND.
--     court_fee_payment        — a recorded payment + e-receipt (receipt_no, paid_at, mode) and its
--                                reconciliation status. Treasury is referenced by id (treasury_ref);
--                                no treasury call is made here.
--     court_fee_receipt_counter — per (tenant, fiscal year) receipt sequence.
--   Every mutable table carries the optimistic-lock `version`.
--
--   ADDITIVE and IDEMPOTENT (IF NOT EXISTS / DROP-then-CREATE policy).
--
-- Row-level security: ENABLE + FORCE + NULLIF-safe tenant_isolation policy (an UNSET
--   app.tenant_id yields NULL → no rows, fail-closed).
--
-- Rollback (DESTRUCTIVE — needs tech-lead/DBA written approval; no auto down-migration):
--   DROP TABLE IF EXISTS court.court_fee_receipt_counter, court.court_fee_payment,
--     court.court_fee_adjustment, court.court_fee_assessment, court.court_fee_schedule;
-- Affected services: court-service only.
-- ═══════════════════════════════════════════════════════════════════════════════

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS court.court_fee_schedule (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    fee_type          VARCHAR(16) NOT NULL
                      CHECK (fee_type IN ('filing','appeal','copy','process','inspection','penalty','cost')),
    case_type         VARCHAR(64),
    court_id          UUID,
    action            VARCHAR(64),
    label             VARCHAR(200) NOT NULL,
    calc_method       VARCHAR(16) NOT NULL DEFAULT 'flat'
                      CHECK (calc_method IN ('flat','per_unit','ad_valorem')),
    base_minor        BIGINT NOT NULL DEFAULT 0 CHECK (base_minor >= 0),
    unit_minor        BIGINT NOT NULL DEFAULT 0 CHECK (unit_minor >= 0),
    rate_bps          INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0 AND rate_bps <= 10000),
    min_minor         BIGINT NOT NULL DEFAULT 0 CHECK (min_minor >= 0),
    max_minor         BIGINT CHECK (max_minor IS NULL OR max_minor >= min_minor),
    effective_from    DATE NOT NULL,
    effective_to      DATE,
    active            BOOLEAN NOT NULL DEFAULT true,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_court_fee_schedule_range CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE TABLE IF NOT EXISTS court.court_fee_assessment (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    case_id           UUID,
    ref_type          VARCHAR(24) NOT NULL DEFAULT 'other',
    ref_id            UUID,
    fee_type          VARCHAR(16) NOT NULL
                      CHECK (fee_type IN ('filing','appeal','copy','process','inspection','penalty','cost')),
    case_type         VARCHAR(64),
    court_id          UUID,
    action            VARCHAR(64),
    schedule_id       UUID NOT NULL,
    quantity          INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
    claim_value_minor BIGINT CHECK (claim_value_minor IS NULL OR claim_value_minor >= 0),
    as_of             DATE NOT NULL,
    gross_minor       BIGINT NOT NULL CHECK (gross_minor >= 0),
    exemption_minor   BIGINT NOT NULL DEFAULT 0 CHECK (exemption_minor >= 0),
    waiver_minor      BIGINT NOT NULL DEFAULT 0 CHECK (waiver_minor >= 0),
    net_minor         BIGINT NOT NULL CHECK (net_minor >= 0),
    paid_minor        BIGINT NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
    refunded_minor    BIGINT NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0),
    status            VARCHAR(16) NOT NULL DEFAULT 'assessed'
                      CHECK (status IN ('assessed','partially_paid','paid','exempted','waived','refunded')),
    breakdown         JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_court_fee_assessment_net CHECK (net_minor = gross_minor - exemption_minor - waiver_minor),
    CONSTRAINT chk_court_fee_assessment_refund CHECK (refunded_minor <= paid_minor)
);

CREATE TABLE IF NOT EXISTS court.court_fee_adjustment (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    assessment_id     UUID NOT NULL,
    payment_id        UUID,
    kind              VARCHAR(16) NOT NULL CHECK (kind IN ('exemption','waiver','refund')),
    basis             VARCHAR(64) NOT NULL,
    amount_minor      BIGINT CHECK (amount_minor IS NULL OR amount_minor > 0),
    approved_minor    BIGINT CHECK (approved_minor IS NULL OR approved_minor > 0),
    reason            VARCHAR(1000) NOT NULL,
    status            VARCHAR(16) NOT NULL DEFAULT 'requested'
                      CHECK (status IN ('requested','approved','rejected')),
    requested_by      UUID NOT NULL,
    decided_by        UUID,
    decided_at        TIMESTAMPTZ,
    decision_remarks  VARCHAR(1000),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT chk_court_fee_adjustment_sod CHECK (decided_by IS NULL OR decided_by <> requested_by)
);

CREATE TABLE IF NOT EXISTS court.court_fee_payment (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    assessment_id     UUID NOT NULL,
    amount_minor      BIGINT NOT NULL CHECK (amount_minor > 0),
    refunded_minor    BIGINT NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0 AND refunded_minor <= amount_minor),
    mode              VARCHAR(16) NOT NULL
                      CHECK (mode IN ('cash','online','challan','treasury','dd','cheque','upi')),
    payment_ref       VARCHAR(128) NOT NULL,
    treasury_ref      VARCHAR(128),
    paid_at           TIMESTAMPTZ NOT NULL,
    receipt_no        VARCHAR(32) NOT NULL,
    receipt_issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    status            VARCHAR(16) NOT NULL DEFAULT 'received' CHECK (status IN ('received','refunded')),
    reconciliation_status VARCHAR(16) NOT NULL DEFAULT 'pending'
                      CHECK (reconciliation_status IN ('pending','matched','mismatched')),
    statement_minor   BIGINT CHECK (statement_minor IS NULL OR statement_minor >= 0),
    reconciled_at     TIMESTAMPTZ,
    reconciled_by     UUID,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by        UUID,
    updated_by        UUID,
    version           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS court.court_fee_receipt_counter (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID NOT NULL,
    fiscal_year       VARCHAR(7) NOT NULL,
    last_seq          INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- RLS (ENABLE + FORCE + NULLIF-safe tenant policy) — identical to 0032.
ALTER TABLE court.court_fee_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_fee_schedule FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_fee_schedule;
CREATE POLICY tenant_isolation ON court.court_fee_schedule
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_fee_assessment ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_fee_assessment FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_fee_assessment;
CREATE POLICY tenant_isolation ON court.court_fee_assessment
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_fee_adjustment ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_fee_adjustment FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_fee_adjustment;
CREATE POLICY tenant_isolation ON court.court_fee_adjustment
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_fee_payment ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_fee_payment FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_fee_payment;
CREATE POLICY tenant_isolation ON court.court_fee_payment
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE court.court_fee_receipt_counter ENABLE ROW LEVEL SECURITY;
ALTER TABLE court.court_fee_receipt_counter FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON court.court_fee_receipt_counter;
CREATE POLICY tenant_isolation ON court.court_fee_receipt_counter
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- INDEXES (tables are brand-new/empty: plain CREATE INDEX is instant).
-- One schedule row per (tenant, fee_type, case_type, court, action, effective_from); NULL = wildcard.
CREATE UNIQUE INDEX IF NOT EXISTS uq_court_fee_schedule_scope
    ON court.court_fee_schedule(tenant_id, fee_type, COALESCE(case_type, ''),
       COALESCE(court_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(action, ''), effective_from);
CREATE INDEX IF NOT EXISTS idx_court_fee_schedule_lookup
    ON court.court_fee_schedule(tenant_id, fee_type, active, effective_from);
CREATE INDEX IF NOT EXISTS idx_court_fee_assessment_case
    ON court.court_fee_assessment(tenant_id, case_id, created_at);
CREATE INDEX IF NOT EXISTS idx_court_fee_assessment_status
    ON court.court_fee_assessment(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_court_fee_adjustment_assessment
    ON court.court_fee_adjustment(tenant_id, assessment_id, status);
CREATE INDEX IF NOT EXISTS idx_court_fee_payment_assessment
    ON court.court_fee_payment(tenant_id, assessment_id, paid_at);
CREATE INDEX IF NOT EXISTS idx_court_fee_payment_recon
    ON court.court_fee_payment(tenant_id, reconciliation_status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_court_fee_payment_receipt
    ON court.court_fee_payment(tenant_id, receipt_no);
CREATE UNIQUE INDEX IF NOT EXISTS uq_court_fee_payment_ref
    ON court.court_fee_payment(tenant_id, assessment_id, payment_ref);
CREATE UNIQUE INDEX IF NOT EXISTS uq_court_fee_receipt_counter
    ON court.court_fee_receipt_counter(tenant_id, fiscal_year);
