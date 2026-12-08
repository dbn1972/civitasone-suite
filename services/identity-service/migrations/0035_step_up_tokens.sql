-- 0035_step_up_tokens.sql — DEF-23: persist step-up tokens so guarded routes can VALIDATE them.
-- Previously POST /v1/devices/step-up returned a random UUID that was never stored; the header was only forwarded.
-- Only the SHA-256 of the token is stored (bearer secret, compare-only). Short TTL (expires_at), bound to tenant + user + device.
-- RLS: ENABLE + FORCE + tenant_isolation_policy in this same file (SEC-010) — no baseline exemption.
-- Idempotent, additive. Rollback: migrations/down/0035_step_up_tokens.sql. Affected services: identity-service.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS devices.step_up_tokens (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL,
  user_id     UUID NOT NULL,
  device_id   UUID NOT NULL,
  token_hash  CHAR(64) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at  TIMESTAMPTZ NOT NULL,
  CONSTRAINT step_up_tokens_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT step_up_tokens_expiry_check CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_step_up_tokens_hash ON devices.step_up_tokens (token_hash);
CREATE INDEX IF NOT EXISTS ix_step_up_tokens_expiry ON devices.step_up_tokens (expires_at);

ALTER TABLE devices.step_up_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices.step_up_tokens FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON devices.step_up_tokens;
CREATE POLICY tenant_isolation_policy ON devices.step_up_tokens
  USING (tenant_id = users.current_tenant_id())
  WITH CHECK (tenant_id = users.current_tenant_id());

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'identity_svc') THEN
    GRANT USAGE ON SCHEMA devices TO identity_svc;
    GRANT SELECT, INSERT, UPDATE, DELETE ON devices.step_up_tokens TO identity_svc;
  END IF;
END $$;
