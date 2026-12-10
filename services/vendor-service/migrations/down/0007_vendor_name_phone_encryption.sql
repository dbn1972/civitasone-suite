-- Down-migration for 0007_vendor_name_phone_encryption.sql.
-- WARNING: only safe BEFORE any row is sealed (or after decrypting them): enc:v2
-- ciphertext does not fit varchar(15)/varchar(256) and the ALTER will fail loudly.
SET lock_timeout = '5s';

ALTER TABLE vendor.vendor_registrations ALTER COLUMN vendor_name TYPE varchar(256);
ALTER TABLE vendor.vendor_registrations ALTER COLUMN vendor_phone TYPE varchar(15);
