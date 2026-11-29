-- 0191: re-assert drop of FORCE/RLS on _outbox.messages (CRM relay).
--
-- Incident 2026-11-21 → 2026-11-28 (8-day silent production-pilot outage on
-- civitas_crm): _outbox.messages had RLS re-ENABLED + FORCED with policy
-- `tenant_isolation_policy (tenant_id = crm.current_tenant_id())`. The relay
-- role `crm_svc` is NOBYPASSRLS and relayOnce polls cross-tenant with no
-- app.tenant_id GUC, so current_tenant_id() is empty → the policy matched zero
-- rows → the relay selected 0 rows every 500ms, published nothing, and logged
-- nothing. Backlog grew to ~77k unpublished (incl. ~3k audit.event.record — an
-- audit-trail hole) while every worker restart kept "succeeding".
--
-- migration 0032 already DISABLE+NO-FORCE'd this table; something (re-migration
-- / installer / reseed — not 0092, which touches only named crm.* tables)
-- re-forced it. This re-asserts 0032's DDL so a redeploy/reseed cannot leave the
-- relay blind, and the new packages/outbox health probe
-- (`outbox_relay_rls_enforced`) now makes any recurrence loud within a minute.
--
-- SCOPE: ONLY `_outbox.messages` (internal relay table). Domain-table RLS is
-- untouched — tenant isolation is enforced on domain tables at insert time and
-- again in consumers via runWithTenant. Idempotent: safe to re-run.

SET lock_timeout = '5s';

DO $body$
BEGIN
  IF to_regclass('_outbox.messages') IS NULL THEN
    RAISE NOTICE '0191 skip: _outbox.messages does not exist';
    RETURN;
  END IF;

  -- Drop both historical policy names used across the fleet.
  EXECUTE 'DROP POLICY IF EXISTS tenant_isolation ON _outbox.messages';
  EXECUTE 'DROP POLICY IF EXISTS tenant_isolation_policy ON _outbox.messages';

  EXECUTE 'ALTER TABLE _outbox.messages NO FORCE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE _outbox.messages DISABLE ROW LEVEL SECURITY';
END
$body$;
