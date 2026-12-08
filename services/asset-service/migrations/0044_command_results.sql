-- 0044_command_results.sql
-- DEF-30: per-command terminal outcome store for asset-service, keyed by the
-- command id already returned to the caller in every 202 (`data.id`). The
-- transfer / dispose / submit-approval / depreciation consumers used to catch
-- and log failures, so a rejected command was dropped silently after the 202.
-- They now rethrow (queue retries, then dead-letters) and the terminal outcome
-- is recorded here so GET /v1/assets/commands/:commandId can report it.
--
-- Shape = the evolved @civitasone/outbox command_results (code/params/attempts/...).
-- No RLS, same as procurement 0039: the retention purge (startOutboxPurge in
-- worker.ts) deletes across tenants with no app.tenant_id GUC; READ isolation
-- is the explicit tenant_id filter in getCommandResult().
CREATE SCHEMA IF NOT EXISTS _inbox;

CREATE TABLE IF NOT EXISTS _inbox.command_results (
  message_id     uuid PRIMARY KEY,
  tenant_id      uuid NOT NULL,
  topic          varchar(128) NOT NULL,
  status         varchar(16) NOT NULL CHECK (status IN ('succeeded', 'rejected', 'failed')),
  reason         text,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  code           varchar(64),
  params         jsonb,
  actor_id       uuid,
  correlation_id varchar(64),
  resource_type  varchar(64),
  resource_id    uuid,
  attempts       integer NOT NULL DEFAULT 1,
  retryable      boolean NOT NULL DEFAULT false,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_asset_command_results_tenant ON _inbox.command_results (tenant_id);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'asset_svc') THEN
    GRANT USAGE ON SCHEMA _inbox TO asset_svc;
    GRANT SELECT, INSERT, UPDATE, DELETE ON _inbox.command_results TO asset_svc;
  END IF;
END $$;
