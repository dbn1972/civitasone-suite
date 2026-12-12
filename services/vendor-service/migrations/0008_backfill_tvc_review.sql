-- Purpose: DEF-57 follow-up. Licence issuance and renewal approval now require a completed,
-- approving town_vending_committee review. Backfill one for every registration that is
-- already 'approved' or already holds a licence but has none, so existing/seed data is not
-- stranded. Idempotent: only inserts where no town_vending_committee review exists.
-- Rollback: DELETE FROM vendor.vendor_committee_reviews WHERE findings @> '{"backfill":"DEF-57"}';
-- Affected services: vendor-service

SET lock_timeout = '5s';

INSERT INTO vendor.vendor_committee_reviews
  (tenant_id, registration_id, committee_type, status, findings, recommendation, reviewed_at, created_by, updated_by)
SELECT r.tenant_id, r.id, 'town_vending_committee', 'reviewed',
       '{"backfill":"DEF-57","note":"Committee approval recorded retroactively for an already-approved registration"}'::jsonb,
       'approve', now(), r.created_by, r.created_by
FROM vendor.vendor_registrations r
WHERE (r.status = 'approved'
       OR EXISTS (SELECT 1 FROM vendor.vendor_licences l
                  WHERE l.registration_id = r.id AND l.tenant_id = r.tenant_id))
  AND NOT EXISTS (SELECT 1 FROM vendor.vendor_committee_reviews c
                  WHERE c.registration_id = r.id AND c.tenant_id = r.tenant_id
                    AND c.committee_type = 'town_vending_committee');
