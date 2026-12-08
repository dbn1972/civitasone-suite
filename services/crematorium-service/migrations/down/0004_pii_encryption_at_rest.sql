-- Down-migration for 0004_pii_encryption_at_rest.sql (DEF-11).
-- Run via scripts/ops/migrate-rollback.sh (single transaction). REFUSES while any column holds
-- enc:v2 ciphertext: decrypt the data first (a rollback must never leave unreadable ciphertext
-- in a plaintext-typed column). FORCE RLS is lifted only inside this transaction so the check
-- sees every tenant, and is re-asserted before it ends.

SET lock_timeout = '5s';

-- Explicit transaction: atomic even if run with plain psql -f (a refused rollback must never
-- leave the table at NO FORCE ROW LEVEL SECURITY).
BEGIN;

ALTER TABLE crematorium.crematorium_bookings NO FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM crematorium.crematorium_bookings WHERE applicant_phone LIKE 'enc:v2:%') THEN
    RAISE EXCEPTION 'DEF-11 rollback refused: crematorium.crematorium_bookings holds enc:v2 ciphertext; decrypt it first';
  END IF;
END $$;
ALTER TABLE crematorium.crematorium_bookings
  ALTER COLUMN applicant_phone TYPE varchar(20);
ALTER TABLE crematorium.crematorium_bookings FORCE ROW LEVEL SECURITY;

ALTER TABLE crematorium.crematorium_facilities NO FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM crematorium.crematorium_facilities WHERE contact_phone LIKE 'enc:v2:%') THEN
    RAISE EXCEPTION 'DEF-11 rollback refused: crematorium.crematorium_facilities holds enc:v2 ciphertext; decrypt it first';
  END IF;
END $$;
ALTER TABLE crematorium.crematorium_facilities
  ALTER COLUMN contact_phone TYPE varchar(20);
ALTER TABLE crematorium.crematorium_facilities FORCE ROW LEVEL SECURITY;

COMMIT;
