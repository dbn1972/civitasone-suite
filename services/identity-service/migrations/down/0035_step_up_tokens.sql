-- Down-migration for 0035_step_up_tokens.sql. Outstanding step-up tokens (<=5 min TTL) are lost; users re-step-up.
-- Run via scripts/ops/migrate-rollback.sh, never by hand.
SET lock_timeout = '5s';
DROP TABLE IF EXISTS devices.step_up_tokens;
