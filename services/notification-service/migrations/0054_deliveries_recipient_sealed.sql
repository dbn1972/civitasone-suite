-- Migration 0054 (VIS-06, DPDP): seal deliveries.recipient at rest + add the erasure lookup index.
--
-- Until now deliveries.deliveries.recipient held the recipient's phone/email in CLEARTEXT, so a DPDP
-- erasure of a visitor left their phone readable here. The application now seals the column (AES-256-GCM
-- envelope, `encryptedText`) on every write and reads it back transparently.
--
--   1. recipient: varchar(254) -> text. An enc:v2 envelope is longer than the cleartext (a 254-char email
--      would not fit). varchar->text is a catalog-only change (no table rewrite).
--   2. recipient_hash: keyed blind index (HMAC) of the canonical recipient. Ciphertext carries a random IV, so
--      equality lookups cannot use `recipient`; the DPDP erasure consumer (modules/dpdp/consumer.ts) finds a
--      subject's rows through this column. Nullable: existing rows get it from the backfill.
--   3. The old btree on `recipient` is useless over ciphertext (and indexes cleartext until sealed): dropped.
--
-- Existing rows are NOT sealed by this migration — the AES/HMAC keys are app-held and SQL cannot encrypt.
-- Run scripts/backfill-delivery-recipient.mjs once after deploy (see its header for the RLS requirement).
-- Reads of not-yet-sealed rows keep working (decryptPii passes cleartext through).
--
-- IDEMPOTENT: every statement is guarded / a no-op on re-run.
SET lock_timeout = '5s';

ALTER TABLE deliveries.deliveries ALTER COLUMN recipient TYPE text;
ALTER TABLE deliveries.deliveries ADD COLUMN IF NOT EXISTS recipient_hash varchar(64);

CREATE INDEX IF NOT EXISTS idx_deliveries_tenant_recipient_hash
  ON deliveries.deliveries (tenant_id, recipient_hash)
  WHERE recipient_hash IS NOT NULL;

DROP INDEX IF EXISTS deliveries.idx_deliveries_recipient;
