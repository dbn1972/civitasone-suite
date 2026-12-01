-- 0065_msme_rulepack_labels.sql
-- Clears stale Section 8 / FCRA rule-pack labels from the MSME profile (small_office).
-- 0026 gave small_office the Section-8 labels (commercial_accrual_fcra / grants_donations / fcra_12a_80g); 0062 relabelled the
-- profile to "Small business / MSME" but intentionally left rule_packs alone. These strings are DISPLAY LABELS only (nothing
-- reads them for behaviour; see 0062 + composition/profile-onboard.ts), so correcting them is cosmetic. Only the three
-- Section-8 keys change; pay/leave/appraisal/separation/procurement_rulebook are already MSME-appropriate and untouched.
-- The section8 profile (0062) keeps the FCRA labels. Idempotent: only rewrites rows still carrying the Section-8 values.
-- ROLLBACK: UPDATE composition.org_profile SET rule_packs = rule_packs || '{"accounting_basis":"commercial_accrual_fcra","revenue_type":"grants_donations","audit_profile":"fcra_12a_80g"}'::jsonb WHERE code = 'small_office';
SET lock_timeout = '5s';

UPDATE composition.org_profile
   SET rule_packs = rule_packs || '{"accounting_basis":"commercial_accrual","revenue_type":"sales_service","audit_profile":"statutory_gst"}'::jsonb
 WHERE code = 'small_office'
   AND rule_packs->>'audit_profile' = 'fcra_12a_80g';
