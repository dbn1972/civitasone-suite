-- 0036_step_up_tokens_tenant_index.sql — PERF-002: tenant-index-guard requires every RLS tenant table to have an index
-- whose LEADING column is tenant_id. devices.step_up_tokens (0035) only had (token_hash) and (expires_at).
-- Composite (tenant_id, user_id) matches the access pattern in devices/repo.ts (expired-token purge + validate both filter tenant_id AND user_id).
-- Note: CREATE INDEX CONCURRENTLY cannot run inside a transaction block (migrations are applied per file via psql -f, no wrapping txn).
-- Idempotent, additive. Rollback: migrations/down/0036_step_up_tokens_tenant_index.sql. Affected services: identity-service.
SET lock_timeout = '5s';

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_step_up_tokens_tenant
  ON devices.step_up_tokens (tenant_id, user_id);
