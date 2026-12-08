-- Down-migration for 0004_pii_encryption_at_rest.sql (DEF-11).
-- Run via scripts/ops/migrate-rollback.sh (single transaction). REFUSES while any column holds
-- enc:v2 ciphertext: decrypt the data first (a rollback must never leave unreadable ciphertext
-- in a plaintext-typed column). FORCE RLS is lifted only inside this transaction so the check
-- sees every tenant, and is re-asserted before it ends.

SET lock_timeout = '5s';

-- Explicit transaction: atomic even if run with plain psql -f (a refused rollback must never
-- leave the table at NO FORCE ROW LEVEL SECURITY).
BEGIN;

ALTER TABLE event.event_applications NO FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM event.event_applications WHERE organiser_name LIKE 'enc:v2:%' OR organiser_phone LIKE 'enc:v2:%') THEN
    RAISE EXCEPTION 'DEF-11 rollback refused: event.event_applications holds enc:v2 ciphertext; decrypt it first';
  END IF;
END $$;
ALTER TABLE event.event_applications
  ALTER COLUMN organiser_name TYPE varchar(256),
  ALTER COLUMN organiser_phone TYPE varchar(15);
ALTER TABLE event.event_applications FORCE ROW LEVEL SECURITY;

COMMIT;
