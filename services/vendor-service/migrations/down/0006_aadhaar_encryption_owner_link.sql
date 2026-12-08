-- Down-migration for 0006_aadhaar_encryption_owner_link.sql (DEF-10/DEF-21).
-- vendor_aadhaar is NOT narrowed back (ciphertext would not fit varchar(12));
-- only the additive objects are dropped.
SET lock_timeout = '5s';

DROP TABLE IF EXISTS vendor.vendor_consents;
DROP INDEX IF EXISTS vendor.vendor_lic_owner_idx;
DROP INDEX IF EXISTS vendor.vendor_reg_owner_idx;
ALTER TABLE vendor.vendor_licences DROP COLUMN IF EXISTS owner_user_id;
ALTER TABLE vendor.vendor_registrations DROP COLUMN IF EXISTS owner_user_id;
