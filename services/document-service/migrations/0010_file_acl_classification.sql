-- Purpose: DEF-34 (G-DOC-05/06) per-file access control. Adds a classification level to document.files so that access is
--          no longer tenant-wide: a file is readable only by its owner (created_by), by users it is explicitly shared with
--          (document.file_shares, active = revoked_at IS NULL), and - depending on its classification - by everyone in the
--          tenant ('open') or by document_admin/super_admin ('restricted'). 'confidential' = owner + explicit share only.
--          Existing rows become 'restricted' (default-deny): owner + shared users + document admins, not every document_user.
-- Rollback: DROP INDEX IF EXISTS document.idx_document_file_shares_acl;
--           ALTER TABLE document.files DROP CONSTRAINT IF EXISTS document_files_classification_chk;
--           ALTER TABLE document.files DROP COLUMN IF EXISTS classification;
-- Affected services: document-service (modules/files schema + read paths, modules/sharing)
-- Additive and idempotent. Safe to re-run. Requires 0001.
SET lock_timeout = '5s';

ALTER TABLE document.files ADD COLUMN IF NOT EXISTS classification varchar(16) NOT NULL DEFAULT 'restricted';
DO $$ BEGIN
  ALTER TABLE document.files
    ADD CONSTRAINT document_files_classification_chk CHECK (classification IN ('open', 'restricted', 'confidential'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ACL lookups: "is this actor actively shared on this file" / "files shared with this actor"
CREATE INDEX IF NOT EXISTS idx_document_file_shares_acl
  ON document.file_shares(tenant_id, file_id, shared_with) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_document_files_tenant_owner ON document.files(tenant_id, created_by);
