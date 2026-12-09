-- 0026_legal_clearance.sql
-- DEF-32: contract-service never consumed legal.contract_review.cleared, so a high-value contract was activated with no
-- legal clearance. This table records each clearance (written by modules/contracts/legal-consumer.ts) for the activation
-- gate (modules/contracts/legal-gate.ts): a contract at/above LEGAL_CLEARANCE_THRESHOLD_MINOR (default Rs 1 crore) is
-- activated only when a row exists whose contract_ref is its contract number (or id).
-- Additive and idempotent; one atomic unit (explicit BEGIN/COMMIT: the runner is not single-transaction).
-- Rollback: DROP TABLE IF EXISTS contracts.contract_legal_clearances;
-- Affected services: contract-service

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS contracts.contract_legal_clearances (
  tenant_id    uuid NOT NULL,
  review_id    uuid NOT NULL,
  contract_ref text NOT NULL,
  value_minor  text NOT NULL,
  cleared_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, review_id)
);
CREATE INDEX IF NOT EXISTS idx_contract_legal_clearances_ref ON contracts.contract_legal_clearances (tenant_id, contract_ref);

ALTER TABLE contracts.contract_legal_clearances ENABLE ROW LEVEL SECURITY;
ALTER TABLE contracts.contract_legal_clearances FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON contracts.contract_legal_clearances;
CREATE POLICY tenant_isolation ON contracts.contract_legal_clearances
  USING (tenant_id = contracts.current_tenant_id())
  WITH CHECK (tenant_id = contracts.current_tenant_id());

COMMIT;
