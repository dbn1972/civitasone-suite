-- Vendor name + phone are now sealed at rest with the fleet enc:v2 envelope
-- (same as vendor_aadhaar since 0006), so both columns must hold ciphertext:
-- widen varchar(256)/varchar(15) -> text. Idempotent (re-running TYPE text on a
-- text column is a no-op). Existing plaintext rows stay readable (decryptPii
-- passes legacy plaintext through) until sealed by the backfill:
--   node scripts/ops/backfill-vendor-pii.mjs   (OWNER-RUN deploy step, see script header)
-- A SQL migration cannot seal them: the AES key is app-held and the tables are
-- FORCE ROW LEVEL SECURITY, so the migrator role would silently see zero rows.
-- Rollback: migrations/down/0007_vendor_name_phone_encryption.sql
-- Affected services: vendor-service

SET lock_timeout = '5s';

ALTER TABLE vendor.vendor_registrations ALTER COLUMN vendor_name TYPE text;
ALTER TABLE vendor.vendor_registrations ALTER COLUMN vendor_phone TYPE text;
