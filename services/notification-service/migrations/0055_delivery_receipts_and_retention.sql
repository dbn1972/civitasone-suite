-- Migration 0055 (DEF-41 retention + DEF-77 delivery receipts), notification-service.
--
--   1. deliveries.deliveries.purged_at: stamped by the retention sweep (modules/retention) when a row's
--      recipient + retry content have been scrubbed. Also the sweep's "not yet purged" filter.
--   2. deliveries.deliveries.provider_message_id: provider-assigned id (Twilio SID / Meta wamid / SES id) so a
--      status callback that carries only the provider id can find its delivery (G-08).
--   3. deliveries.delivery_receipts: append-only provider receipts (sent/delivered/read/failed). Idempotent on
--      (tenant, delivery, provider_status, occurred_at) so a provider retrying a callback does not duplicate.
--   4. Retention-sweep discovery indexes (partial: only rows still awaiting purge).
--
-- Message bodies themselves need no DDL: they are sealed by the application (enc:v2 AES-256-GCM,
-- shared/pii-crypto.ts) in columns that already exist — deliveries.retry_payload (jsonb), dnd.held_notifications
-- .delivery_payload (jsonb), push.in_app_messages.body (text), stream.notifications.body (text). Rows written
-- before this release stay readable (decryptPii passes cleartext through) until the retention sweep removes them.
--
-- IDEMPOTENT: every statement is guarded / a no-op on re-run.
SET lock_timeout = '5s';

ALTER TABLE deliveries.deliveries ADD COLUMN IF NOT EXISTS purged_at timestamptz;
ALTER TABLE deliveries.deliveries ADD COLUMN IF NOT EXISTS provider_message_id varchar(128);

CREATE INDEX IF NOT EXISTS idx_deliveries_tenant_provider_message
  ON deliveries.deliveries (tenant_id, provider_message_id)
  WHERE provider_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_deliveries_retention_pending
  ON deliveries.deliveries (created_at)
  WHERE purged_at IS NULL;

CREATE TABLE IF NOT EXISTS deliveries.delivery_receipts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  delivery_id         uuid NOT NULL,
  provider            varchar(32)  NOT NULL,
  provider_message_id varchar(128),
  status              varchar(16)  NOT NULL,
  provider_status     varchar(64)  NOT NULL,
  error_code          varchar(64),
  occurred_at         timestamptz  NOT NULL,
  created_at          timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT chk_delivery_receipt_status CHECK (status IN ('sent', 'delivered', 'read', 'failed')),
  CONSTRAINT uq_delivery_receipt UNIQUE (tenant_id, delivery_id, provider_status, occurred_at)
);

CREATE INDEX IF NOT EXISTS idx_delivery_receipts_delivery
  ON deliveries.delivery_receipts (tenant_id, delivery_id, occurred_at);

ALTER TABLE deliveries.delivery_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE deliveries.delivery_receipts FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'deliveries' AND tablename = 'delivery_receipts' AND policyname = 'tenant_isolation_policy'
  ) THEN
    CREATE POLICY tenant_isolation_policy ON deliveries.delivery_receipts
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'notification_svc') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON deliveries.delivery_receipts TO notification_svc;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'notification_scanner') THEN
    GRANT SELECT ON deliveries.delivery_receipts TO notification_scanner;
  END IF;
END $$;
