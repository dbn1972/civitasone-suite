-- 0027_contract_number_uniqueness.sql
-- N-C6: 3 concurrent POST /v1/contract/contracts with the same contractNo all returned 202 (the synchronous
-- duplicate pre-check is a read, so it races) and the queue consumer then silently dropped the losers on
-- UNIQUE(tenant_id, contract_no). Two additive pieces:
--  1. contracts.contract_number_reservations: the API claims the (tenant, normalised number) atomically BEFORE
--     enqueuing, so exactly one concurrent create wins and the rest get a synchronous 409 DUPLICATE_NUMBER.
--     A stale claim (> 10 min, no contract row) is taken over by the next create, so a dropped command never
--     blocks a number forever.
--  2. A functional UNIQUE index on (tenant_id, lower(btrim(contract_no))) so "CON-1" and " con-1 " are the same
--     number at the authoritative DB level too. Skipped (with a WARNING) if existing rows already collide, so the
--     migration can never fail a deploy; the reservation still enforces it for new creates.
-- Additive and idempotent; one atomic unit (explicit BEGIN/COMMIT: the runner is not single-transaction).
-- Rollback: DROP INDEX IF EXISTS contracts.uq_contract_contracts_contract_no_norm;
--           DROP TABLE IF EXISTS contracts.contract_number_reservations;
-- Affected services: contract-service

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS contracts.contract_number_reservations (
  tenant_id   uuid        NOT NULL,
  number_key  text        NOT NULL,
  contract_id uuid        NOT NULL,
  reserved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, number_key)
);

ALTER TABLE contracts.contract_number_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE contracts.contract_number_reservations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON contracts.contract_number_reservations;
CREATE POLICY tenant_isolation ON contracts.contract_number_reservations
  USING (tenant_id = contracts.current_tenant_id())
  WITH CHECK (tenant_id = contracts.current_tenant_id());

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM contracts.contract_contracts
    GROUP BY tenant_id, lower(btrim(contract_no)) HAVING count(*) > 1
  ) THEN
    RAISE WARNING 'N-C6: existing contract numbers collide case/space-insensitively; skipping uq_contract_contracts_contract_no_norm (reservation still enforces new creates)';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_contract_contracts_contract_no_norm
      ON contracts.contract_contracts (tenant_id, lower(btrim(contract_no)));
  END IF;
END $$;

COMMIT;
