-- 0052_po_legal_clearance.sql
-- DEF-32: the legal clearance gate was dead. legal.contract_review.cleared was cached for 24h and nothing read it, so a
-- high-value PO was approved with no legal clearance. This adds:
--   1. po.procurement_pos.legal_review_id: the legal-service contract review a PO cites (nullable; set at create).
--   2. po.legal_clearances: durable record of every legal.contract_review.cleared event, read by the PO approval gate
--      (po-approval path, modules/clearance/gate.ts) for a PO at/above LEGAL_CLEARANCE_THRESHOLD_MINOR (default Rs 1 crore).
-- Additive and idempotent. The two changes are one atomic unit (explicit BEGIN/COMMIT: the runner is not single-transaction).
-- Rollback:
--   DROP TABLE IF EXISTS po.legal_clearances;
--   ALTER TABLE po.procurement_pos DROP COLUMN IF EXISTS legal_review_id;
-- Affected services: procurement-service (po, clearance modules)

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE po.procurement_pos ADD COLUMN IF NOT EXISTS legal_review_id uuid;

CREATE TABLE IF NOT EXISTS po.legal_clearances (
  tenant_id    uuid NOT NULL,
  review_id    uuid NOT NULL,
  contract_ref text NOT NULL,
  value_minor  text NOT NULL,
  cleared_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, review_id)
);

ALTER TABLE po.legal_clearances ENABLE ROW LEVEL SECURITY;
ALTER TABLE po.legal_clearances FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON po.legal_clearances;
CREATE POLICY tenant_isolation_policy ON po.legal_clearances
  USING (tenant_id = indent.current_tenant_id())
  WITH CHECK (tenant_id = indent.current_tenant_id());

COMMIT;
