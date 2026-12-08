-- Down-migration for 0004_pii_encryption_at_rest.sql (DEF-11).
-- Run via scripts/ops/migrate-rollback.sh (single transaction). REFUSES while any column holds
-- enc:v2 ciphertext: decrypt the data first (a rollback must never leave unreadable ciphertext
-- in a plaintext-typed column). FORCE RLS is lifted only inside this transaction so the check
-- sees every tenant, and is re-asserted before it ends.

SET lock_timeout = '5s';

-- Explicit transaction: atomic even if run with plain psql -f (a refused rollback must never
-- leave the table at NO FORCE ROW LEVEL SECURITY).
BEGIN;

ALTER TABLE animal.animal_registrations NO FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM animal.animal_registrations WHERE owner_phone LIKE 'enc:v2:%') THEN
    RAISE EXCEPTION 'DEF-11 rollback refused: animal.animal_registrations holds enc:v2 ciphertext; decrypt it first';
  END IF;
END $$;
ALTER TABLE animal.animal_registrations
  ALTER COLUMN owner_phone TYPE varchar(20);
ALTER TABLE animal.animal_registrations FORCE ROW LEVEL SECURITY;

COMMIT;
