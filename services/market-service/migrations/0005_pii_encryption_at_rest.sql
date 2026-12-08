-- DEF-11: municipal citizen PII (name / phone / Aadhaar) is now sealed at rest with the
-- fleet enc:v2 AES-256-GCM envelope via @civitasone/pii-crypto (encryptedText columns).
-- Ciphertext is far longer than the old varchar(n) limits, so the columns are widened to
-- text. This is a catalog-only change in Postgres (no table rewrite, no data change) and
-- keeps the existing plaintext rows readable: decryptPii passes un-prefixed values through.
-- Existing rows are encrypted by the app-layer backfill (the key is app-held, SQL cannot
-- encrypt): node scripts/ops/backfill-municipal-pii.mjs  (needs MUNICIPAL_PII_KEY / PII_ENC_KEY).
-- RLS is untouched (ALTER COLUMN TYPE preserves ENABLE + FORCE ROW LEVEL SECURITY and policies).
-- Rollback: migrations/down/0005_pii_encryption_at_rest.sql (refuses while any ciphertext remains).
-- Affected services: market-service

SET lock_timeout = '5s';

BEGIN;
ALTER TABLE market.market_allotments
  ALTER COLUMN allottee_phone TYPE text,
  ALTER COLUMN allottee_aadhaar TYPE text;

ALTER TABLE market.market_lifecycle_requests
  ALTER COLUMN transferee_aadhaar TYPE text;

COMMIT;
