-- 0196_statutory_rate_ca_verification.sql   (0195 is taken by another in-flight finance fix)
-- DEF-39 (HIGH, statutory). TDS section->rate slabs live in code (src/modules/tds/section-rates.ts) and the API returned them with
-- NO indication of whether a chartered accountant had verified them (the file itself warns they are NOT independently verified).
-- This table records, per tenant, a CA verification of one (section, rate) slab. ABSENCE OF A ROW = UNVERIFIED (the default); the
-- read endpoint GET /v1/finance/tds/section-rates merges these rows over the in-code table and returns caVerified/caVerifiedBy/caVerifiedAt.
-- Minimal by design: no CA-approval workflow (maker/checker, certificate upload) -- a guarded setter only (full flow = follow-up).
-- ADDITIVE. Table spec: tenant_id NOT NULL; ENABLE + FORCE RLS; tenant policy USING + WITH CHECK; UNIQUE(tenant_id,id); tenant-first index.
-- Rollback (only while empty): DROP TABLE gl.statutory_rate_verifications;

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS gl.statutory_rate_verifications (
  id             uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid         NOT NULL,
  section        varchar(10)  NOT NULL,
  rate_pct       numeric(6,3) NOT NULL,
  ca_verified    boolean      NOT NULL DEFAULT false,
  verified_by    uuid,
  verified_at    timestamptz,
  ca_reference   text,
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT statutory_rate_verifications_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT statutory_rate_verifications_slab_key UNIQUE (tenant_id, section, rate_pct),
  CONSTRAINT statutory_rate_verifications_verified_check CHECK (NOT ca_verified OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
);

ALTER TABLE gl.statutory_rate_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE gl.statutory_rate_verifications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON gl.statutory_rate_verifications;
CREATE POLICY tenant_isolation_policy ON gl.statutory_rate_verifications
  USING (tenant_id = budget.current_tenant_id()) WITH CHECK (tenant_id = budget.current_tenant_id());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'finance_svc') THEN
    GRANT SELECT, INSERT, UPDATE ON gl.statutory_rate_verifications TO finance_svc;
  END IF;
END
$$;
