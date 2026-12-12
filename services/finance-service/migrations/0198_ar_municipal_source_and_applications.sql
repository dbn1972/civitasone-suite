-- 0198_ar_municipal_source_and_applications.sql
-- DEF-25 post-merge fixes (receipt-before-accrual, source scoping, new-messageId replay).
--  1. gl.finance_ar_ledger.source gains 'municipal': the municipal demand accrual (revenue-gl/receivable-ledger.ts) used to
--     write no source, so its rows were indistinguishable from platform-billing rows (default 'billing_event') and a municipal
--     receipt could clear them oldest-first. Existing municipal rows (debtor_name 'Municipal demand', written only by that
--     accrual) are backfilled.
--  2. gl.finance_ar_applications: one row per source document (receipt / write_off / waiver) that cleared accrued AR, keyed on the
--     document id, so a replay under a NEW messageId does not clear the sub-ledger twice. It also records a receipt that arrived
--     BEFORE its demand's accrual (parked_minor): the accrual nets it when it lands, so revenue is never double counted.
-- Idempotent. Rollback: DROP TABLE gl.finance_ar_applications; UPDATE gl.finance_ar_ledger SET source='billing_event' WHERE source='municipal';
--   then restore the 2-value CHECK from 0167.
SET lock_timeout = '5s';

ALTER TABLE gl.finance_ar_ledger DROP CONSTRAINT IF EXISTS finance_ar_ledger_source_check;
ALTER TABLE gl.finance_ar_ledger ADD CONSTRAINT finance_ar_ledger_source_check
  CHECK (source IN ('billing_event', 'opening_import', 'municipal'));
UPDATE gl.finance_ar_ledger SET source = 'municipal' WHERE source = 'billing_event' AND debtor_name = 'Municipal demand';

CREATE TABLE IF NOT EXISTS gl.finance_ar_applications (
  tenant_id            uuid        NOT NULL,
  doc_type             varchar(16) NOT NULL CHECK (doc_type IN ('receipt', 'write_off', 'waiver')),
  doc_id               text        NOT NULL,
  demand_id            uuid,
  assessee_id          uuid,
  amount_minor         bigint      NOT NULL CHECK (amount_minor > 0),
  cleared_minor        bigint      NOT NULL DEFAULT 0 CHECK (cleared_minor >= 0),
  parked_minor         bigint      NOT NULL DEFAULT 0 CHECK (parked_minor >= 0),
  parked_settled_minor bigint      NOT NULL DEFAULT 0 CHECK (parked_settled_minor >= 0 AND parked_settled_minor <= parked_minor),
  created_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, doc_type, doc_id)
);
CREATE INDEX IF NOT EXISTS idx_finance_ar_applications_parked
  ON gl.finance_ar_applications (tenant_id, demand_id, created_at) WHERE parked_minor > parked_settled_minor;

ALTER TABLE gl.finance_ar_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE gl.finance_ar_applications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gl.finance_ar_applications;
CREATE POLICY tenant_isolation_policy ON gl.finance_ar_applications
  USING (tenant_id = budget.current_tenant_id())
  WITH CHECK (tenant_id = budget.current_tenant_id());
