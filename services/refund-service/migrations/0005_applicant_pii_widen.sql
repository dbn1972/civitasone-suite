-- Purpose: DEF-12 -- applicant_name / applicant_phone were stored in cleartext.
-- The service now seals both with the same AES-256-GCM envelope it already uses
-- for the disbursement bank account number (enc:v2:<keyid>:<base64>, key from
-- PII_ENC_KEY / REFUND_PII_KEY, fail-closed 503 ENCRYPTION_UNAVAILABLE when
-- unset). The envelope is longer than the plaintext (varchar(15) phone and
-- varchar(256) name cannot hold it), so both columns are widened to text. The
-- input length limits (name <=256, phone 10..15) remain enforced by the Zod
-- schema in requests/routes.ts.
-- Existing rows: this migration is schema-only (the key lives in the app, not
-- in SQL). Legacy plaintext rows stay readable (decryptPii passes values without
-- the enc: prefix through); seal them with the backfill, which is idempotent:
--   pnpm --filter @civitasone/refund-service exec tsx src/scripts/backfill-applicant-pii.ts
-- Rollback (only valid once no sealed rows remain / after decrypting them):
--   ALTER TABLE refund.refund_requests ALTER COLUMN applicant_name TYPE varchar(256);
--   ALTER TABLE refund.refund_requests ALTER COLUMN applicant_phone TYPE varchar(15);
-- Affected services: refund-service

SET lock_timeout = 5s;

ALTER TABLE refund.refund_requests ALTER COLUMN applicant_name TYPE text;
ALTER TABLE refund.refund_requests ALTER COLUMN applicant_phone TYPE text;
