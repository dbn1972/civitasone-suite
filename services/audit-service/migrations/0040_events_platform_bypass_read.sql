-- 0040_events_platform_bypass_read.sql
-- Purpose: DEF-06 — let the scheduled audit hash-chain verifier ENUMERATE tenants.
--   events.events has FORCE ROW LEVEL SECURITY with a strict tenant-match policy, so a system job with
--   no request tenant sees zero rows and cannot discover which tenants have a chain to verify.
--   Same pattern as 0021 (compliance.audit_pending_register): a permissive SELECT-only policy gated
--   by the app.platform_bypass GUC, set only by scopedPlatformRead() in trusted server-side code.
--   INSERT/UPDATE/DELETE remain governed solely by the strict tenant policy (no write bypass).
--   Policies on a partitioned parent apply to queries through the parent.
--
-- Rollback: DROP POLICY platform_bypass_read_policy ON events.events;
-- Affected services: audit-service

SET lock_timeout = '5s';

DROP POLICY IF EXISTS platform_bypass_read_policy ON events.events;
CREATE POLICY platform_bypass_read_policy ON events.events
  FOR SELECT
  USING (current_setting('app.platform_bypass', true) = 'true');
