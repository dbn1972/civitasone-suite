-- Migration 0018: DEF-26 -- fund link + real payment-rail reference.
--
--  scheme.grant_schemes.fund_id            finance fund (gl.funds.id, owned by finance-service; NO cross-service FK) the
--                                          scheme's releases are booked against. NULL = the tenant's GENERAL fund.
--  disbursement.grant_disbursements.rail_reference
--                                          the REAL payment-rail reference (bank UTR / PFMS txn id / cheque number). The
--                                          pfms_txn_id column stays an internal correlation key; a disbursement is only
--                                          marked completed once a real rail_reference is recorded.
--
-- Additive, nullable and idempotent. Safe to re-run. No new table, so no RLS change.
-- Rollback:
--   ALTER TABLE disbursement.grant_disbursements DROP COLUMN IF EXISTS rail_reference;
--   ALTER TABLE scheme.grant_schemes DROP COLUMN IF EXISTS fund_id;
-- Run as: grant_svc on civitas_grant
-- Affected services: grant-service (scheme, disbursement modules)

SET lock_timeout = '5s';

BEGIN;

ALTER TABLE scheme.grant_schemes ADD COLUMN IF NOT EXISTS fund_id uuid;
ALTER TABLE disbursement.grant_disbursements ADD COLUMN IF NOT EXISTS rail_reference text;

COMMIT;
