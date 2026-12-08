-- DEF-13 + DEF-22 (DPDP).
--
-- DEF-13: consent_log.visitor_ref held the RAW visitor phone (route passed body.visitorPhone). The
-- table is append-only and outside the purge worker, so cleartext phones persisted past erasure.
-- The route now passes the opaque visit-request UUID; the purge worker unlinks rows on erasure.
-- This scrubs EXISTING rows: every visitor_ref that is not already an opaque reference (UUID, or a
-- prior 'legacy-'/'erased-' marker) is replaced by a random 'legacy-<uuid>'. The cleartext phone is
-- not recoverable afterwards (intended). The table is FORCE RLS, so as owner we lift FORCE for the
-- duration of the UPDATE (a migration has no tenant GUC) and restore it in the same transaction.
--
-- DEF-22: biometric photo deletion 24h after check-out was documented but never implemented.
-- photo_purged_at records the deletion; the partial index keeps the hourly sweep cheap.
--
-- Idempotent. Rollback (column/index only; scrubbed phones cannot be restored):
--   DROP INDEX IF EXISTS visitor.idx_visit_requests_photo_sweep;
--   ALTER TABLE visitor.visit_requests DROP COLUMN IF EXISTS photo_purged_at;
SET lock_timeout = '5s';

ALTER TABLE visitor.visit_requests ADD COLUMN IF NOT EXISTS photo_purged_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_visit_requests_photo_sweep
  ON visitor.visit_requests (tenant_id) WHERE photo_ref IS NOT NULL;

ALTER TABLE visitor.consent_log NO FORCE ROW LEVEL SECURITY;
UPDATE visitor.consent_log
   SET visitor_ref = 'legacy-' || gen_random_uuid()::text
 WHERE visitor_ref !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND visitor_ref !~ '^(legacy|erased)-';
ALTER TABLE visitor.consent_log FORCE ROW LEVEL SECURITY;
