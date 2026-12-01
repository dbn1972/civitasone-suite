-- 0066_psu_audit_profile_cag_caro.sql
-- Align the PSU org_profile audit_profile label with the canonical code enum. 0026 seeded rule_packs.audit_profile =
-- "cag_dpe" for `psu`, but the only validated/consumed audit_profile values are ("standard","cag_caro")
-- (@civitasone/tenant-profile AUDIT_PROFILES; finance 0187 CHECK; finance auditMarkers() branches on "cag_caro" only).
-- "cag_dpe" has no consumer anywhere. Forward-only relabel; only touches a row still carrying the old value, so an owner
-- edit is never clobbered, and it is idempotent. Other rule_packs keys are preserved. docs/design/PSU-SEGMENT.md section 0.
-- Apply as the owning service role (admin_svc).
-- ROLLBACK: UPDATE composition.org_profile SET rule_packs = jsonb_set(rule_packs, '{audit_profile}', '"cag_dpe"') WHERE code = 'psu' AND rule_packs->>'audit_profile' = 'cag_caro';
SET lock_timeout = '5s';

UPDATE composition.org_profile
   SET rule_packs = jsonb_set(rule_packs, '{audit_profile}', '"cag_caro"'::jsonb)
 WHERE code = 'psu' AND rule_packs->>'audit_profile' = 'cag_dpe';
