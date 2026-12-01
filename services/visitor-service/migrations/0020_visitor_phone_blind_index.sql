-- DEF-01 / DEF-13: keyed blind index for the visitor phone.
--
-- visit_requests.visitor_phone is stored with the app's encryptedText() envelope
-- (AES-256-GCM, RANDOM IV), so the DPDP erasure lookup
-- `WHERE visitor_phone = $1` could never match: erasure-by-phone updated 0 rows
-- yet still told the data subject the request was accepted. This column holds
-- the HMAC-SHA256 blind index (pii-crypto.ts phoneBlindIndex) of the normalized
-- phone. The encrypted column is unchanged.
--
-- consent_log.visitor_ref previously held the RAW phone (DEF-13). New rows now
-- store the same blind index (64 hex chars, fits varchar(64)). No schema change
-- is needed for consent_log; legacy raw-phone refs are removed by the purge
-- worker cascade (it matches both the blind index and the legacy raw value).
--
-- BACKFILL: the blind index is keyed by VISITOR_PII_KEY and cannot be computed
-- in SQL. Existing rows keep a NULL lookup until the app backfills them:
-- dpdp/phone-lookup-backfill.ts runs (idempotently, tenant-scoped, batched)
-- before every erasure-by-phone match in the erasure consumer.
--
-- Idempotent (IF NOT EXISTS). Additive, nullable: safe for running code.
-- Rollback:
--   DROP INDEX IF EXISTS visitor.idx_visit_requests_phone_lookup;
--   ALTER TABLE visitor.visit_requests DROP COLUMN IF EXISTS visitor_phone_lookup;
SET lock_timeout = '5s';

ALTER TABLE visitor.visit_requests ADD COLUMN IF NOT EXISTS visitor_phone_lookup text;
CREATE INDEX IF NOT EXISTS idx_visit_requests_phone_lookup
  ON visitor.visit_requests (tenant_id, visitor_phone_lookup) WHERE visitor_phone_lookup IS NOT NULL;
