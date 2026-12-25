-- 0274: recruitment.hrms_applications.candidate_id -- application <-> candidate link (Recruitment UAT defect D4).
--
-- An application carried the applicant's name/email but no reference to the candidate profile
-- (candidate.hrms_candidates), so the two could only be joined by email string. The column is set at insert
-- (repo.insertApplication / eligibility-repo.insertApplication match the normalised email within the tenant);
-- this migration adds it and back-fills existing rows with the NEWEST non-withdrawn profile matching by email (ORDER BY created_at DESC LIMIT 1).
--
-- Additive and idempotent: nullable column, IF NOT EXISTS, back-fill only touches rows still NULL.
-- No FK on purpose (cross-schema, candidates can be erased under DPDP while the application record stays).
-- Rollback: DROP INDEX IF EXISTS recruitment.hrms_applications_candidate_idx;
--           ALTER TABLE recruitment.hrms_applications DROP COLUMN IF EXISTS candidate_id;
SET lock_timeout = '5s';

ALTER TABLE recruitment.hrms_applications ADD COLUMN IF NOT EXISTS candidate_id uuid;

CREATE INDEX IF NOT EXISTS hrms_applications_candidate_idx
  ON recruitment.hrms_applications (tenant_id, candidate_id) WHERE candidate_id IS NOT NULL;

UPDATE recruitment.hrms_applications a
   SET candidate_id = (
         SELECT c.id FROM candidate.hrms_candidates c
          WHERE c.tenant_id = a.tenant_id
            AND c.normalized_email = lower(btrim(a.email))
            AND c.status <> 'withdrawn'
          ORDER BY c.created_at DESC LIMIT 1)
 WHERE a.candidate_id IS NULL AND a.email IS NOT NULL;
