-- Down-migration for 0005_registration_fee_transaction_id.sql (DEF-03).
SET lock_timeout = '5s';

ALTER TABLE vendor.vendor_registrations
  DROP COLUMN IF EXISTS fee_transaction_id,
  DROP COLUMN IF EXISTS fee_challan_raised_at;
