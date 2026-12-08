-- Down-migration for 0005_pii_encryption_at_rest.sql (DEF-11).
-- Run via scripts/ops/migrate-rollback.sh (single transaction). REFUSES while any column holds
-- enc:v2 ciphertext: decrypt the data first (a rollback must never leave unreadable ciphertext
-- in a plaintext-typed column). FORCE RLS is lifted only inside this transaction so the check
-- sees every tenant, and is re-asserted before it ends.

SET lock_timeout = '5s';

-- Explicit transaction: atomic even if run with plain psql -f (a refused rollback must never
-- leave the table at NO FORCE ROW LEVEL SECURITY).
BEGIN;

ALTER TABLE market.market_allotments NO FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM market.market_allotments WHERE allottee_phone LIKE 'enc:v2:%' OR allottee_aadhaar LIKE 'enc:v2:%') THEN
    RAISE EXCEPTION 'DEF-11 rollback refused: market.market_allotments holds enc:v2 ciphertext; decrypt it first';
  END IF;
END $$;
ALTER TABLE market.market_allotments
  ALTER COLUMN allottee_phone TYPE varchar(20),
  ALTER COLUMN allottee_aadhaar TYPE varchar(12);
ALTER TABLE market.market_allotments FORCE ROW LEVEL SECURITY;

ALTER TABLE market.market_lifecycle_requests NO FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM market.market_lifecycle_requests WHERE transferee_aadhaar LIKE 'enc:v2:%') THEN
    RAISE EXCEPTION 'DEF-11 rollback refused: market.market_lifecycle_requests holds enc:v2 ciphertext; decrypt it first';
  END IF;
END $$;
ALTER TABLE market.market_lifecycle_requests
  ALTER COLUMN transferee_aadhaar TYPE varchar(12);
ALTER TABLE market.market_lifecycle_requests FORCE ROW LEVEL SECURITY;

COMMIT;
