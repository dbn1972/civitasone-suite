-- DEF-03: record WHICH confirmed finance payment settled a vendor
-- registration/licence fee. vendor_registrations.fee_paid already exists
-- (0001) but was never set; it is now set only by the finance
-- `finance.challan.paid` consumer, together with this reference.
-- Rollback: migrations/down/0005_registration_fee_transaction_id.sql
-- Affected services: vendor-service

SET lock_timeout = '5s';

ALTER TABLE vendor.vendor_registrations
  ADD COLUMN IF NOT EXISTS fee_transaction_id varchar(128),
  ADD COLUMN IF NOT EXISTS fee_challan_raised_at timestamptz;

-- Registrations already challaned by the new approval path are the only ones
-- marked; pre-existing approved registrations stay NULL so the idempotent
-- backfill command can raise their licence-fee challan exactly once.
