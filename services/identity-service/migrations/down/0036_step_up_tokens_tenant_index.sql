-- Down-migration for 0036_step_up_tokens_tenant_index.sql. Run via scripts/ops/migrate-rollback.sh, never by hand.
SET lock_timeout = '5s';
DROP INDEX CONCURRENTLY IF EXISTS devices.idx_step_up_tokens_tenant;
