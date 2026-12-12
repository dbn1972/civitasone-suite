-- Purpose: DEF-49 / GAP-INV-002 - a physical-verification count no longer adjusts on-hand directly. It is recorded
--          here as pending_approval; a second authorised actor approves it (maker != checker) before any stock
--          level changes.
-- Rollback: DROP TABLE IF EXISTS entry.physical_verifications;
-- Affected services: stock-service

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS entry.physical_verifications (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL,
  warehouse_id     UUID NOT NULL,
  posting_date     DATE NOT NULL,
  items            JSONB NOT NULL,
  notes            TEXT,
  status           VARCHAR(20) NOT NULL DEFAULT 'pending_approval'
                   CHECK (status IN ('pending_approval', 'approved', 'rejected')),
  created_by       UUID NOT NULL,
  approved_by      UUID,
  approved_at      TIMESTAMPTZ,
  rejected_by      UUID,
  rejected_at      TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  version          INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_physical_verifications_tenant_status
  ON entry.physical_verifications (tenant_id, status, created_at DESC);

ALTER TABLE entry.physical_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE entry.physical_verifications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON entry.physical_verifications;
CREATE POLICY tenant_isolation_policy ON entry.physical_verifications
  USING (tenant_id = item.current_tenant_id())
  WITH CHECK (tenant_id = item.current_tenant_id());
