-- DEF-01 (Critical, DPDP): erasure-by-phone was a silent no-op.
--
-- visit_requests.visitor_phone is stored with the app's encryptedText() envelope (AES-256-GCM,
-- RANDOM IV), so `WHERE visitor_phone = <plaintext>` can never match. The DPDP erasure consumer
-- matched 0 rows yet still sent the "erasure accepted" SMS while the PII was retained.
--
-- visitor_phone_lookup holds the keyed blind index (HMAC-SHA256 via pii-crypto.ts blindIndex, over
-- the canonical phone from visit-request/phone-lookup.ts) used for exact-match lookup. The
-- encrypted visitor_phone column is unchanged.
--
-- Existing rows: the index is keyed by VISITOR_PII_KEY, so SQL alone cannot compute it. Rows with a
-- NULL lookup are backfilled by the app (dpdp/phone-lookup-backfill.ts), idempotently and per
-- tenant, before every erasure match. A purged row (sentinel) is never backfilled.
--
-- Idempotent, additive, nullable: safe for running code.
-- Rollback:
--   DROP INDEX IF EXISTS visitor.idx_visit_requests_tenant_phone_lookup;
--   ALTER TABLE visitor.visit_requests DROP COLUMN IF EXISTS visitor_phone_lookup;
ALTER TABLE visitor.visit_requests ADD COLUMN IF NOT EXISTS visitor_phone_lookup text;
CREATE INDEX IF NOT EXISTS idx_visit_requests_tenant_phone_lookup
  ON visitor.visit_requests (tenant_id, visitor_phone_lookup) WHERE visitor_phone_lookup IS NOT NULL;
