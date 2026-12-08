-- DEF-10 + DEF-21: (a) vendor Aadhaar is now sealed at rest with the fleet
-- enc:v2 envelope, so vendor_aadhaar must hold ciphertext (widen from
-- varchar(12)); legacy plaintext rows stay readable and are always masked on
-- read. (b) an explicit owner link (token user id) on registrations and
-- licences so vendor-role reads can be filtered to the caller's own records.
-- (c) vendor.vendor_consents: DPDP consent record for Aadhaar processing.
-- Rollback: migrations/down/0006_aadhaar_encryption_owner_link.sql
-- Affected services: vendor-service

SET lock_timeout = '5s';

ALTER TABLE vendor.vendor_registrations ALTER COLUMN vendor_aadhaar TYPE text;

BEGIN;
-- The backfill runs without a tenant GUC, and both tables are FORCE ROW LEVEL
-- SECURITY (the owner role would otherwise see zero rows). Lift FORCE only for
-- this transaction; it is re-asserted before COMMIT.
ALTER TABLE vendor.vendor_registrations NO FORCE ROW LEVEL SECURITY;
ALTER TABLE vendor.vendor_licences NO FORCE ROW LEVEL SECURITY;

ALTER TABLE vendor.vendor_registrations ADD COLUMN IF NOT EXISTS owner_user_id uuid;
UPDATE vendor.vendor_registrations SET owner_user_id = created_by WHERE owner_user_id IS NULL;
ALTER TABLE vendor.vendor_registrations ALTER COLUMN owner_user_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS vendor_reg_owner_idx ON vendor.vendor_registrations (tenant_id, owner_user_id);

ALTER TABLE vendor.vendor_licences ADD COLUMN IF NOT EXISTS owner_user_id uuid;
UPDATE vendor.vendor_licences l
   SET owner_user_id = COALESCE(
     (SELECT r.owner_user_id FROM vendor.vendor_registrations r WHERE r.id = l.registration_id),
     l.created_by)
 WHERE l.owner_user_id IS NULL;
ALTER TABLE vendor.vendor_licences ALTER COLUMN owner_user_id SET NOT NULL;

ALTER TABLE vendor.vendor_registrations FORCE ROW LEVEL SECURITY;
ALTER TABLE vendor.vendor_licences FORCE ROW LEVEL SECURITY;
COMMIT;
CREATE INDEX IF NOT EXISTS vendor_lic_owner_idx ON vendor.vendor_licences (tenant_id, owner_user_id);

CREATE TABLE IF NOT EXISTS vendor.vendor_consents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL,
  registration_id  uuid NOT NULL,
  subject_user_id  uuid NOT NULL,
  purpose          varchar(64) NOT NULL,
  notice_version   varchar(32) NOT NULL,
  granted_at       timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid NOT NULL
);
CREATE INDEX IF NOT EXISTS vendor_consent_reg_idx ON vendor.vendor_consents (tenant_id, registration_id);

ALTER TABLE vendor.vendor_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor.vendor_consents FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'vendor_consents' AND schemaname = 'vendor' AND policyname = 'tenant_isolation') THEN
    EXECUTE $pol$
      CREATE POLICY tenant_isolation ON vendor.vendor_consents
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $pol$;
  END IF;
END $$;
