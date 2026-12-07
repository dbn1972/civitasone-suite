-- 0037_plan_upgrades.sql
-- DEF-07 (Financial-Integrity): a self-service plan upgrade used to fabricate a local "razorpay order id"
-- and never charged or activated anything. An upgrade is now a durable row that starts PENDING_PAYMENT
-- with a REAL gateway order id, and flips to ACTIVATED only when a signature-verified payment
-- confirmation for that order arrives (conditional UPDATE ... WHERE status = 'pending_payment').
-- Tenant-scoped with FORCED RLS like subscriptions.downgrade_requests. Additive + idempotent.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS subscriptions.plan_upgrades (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL,
  subscription_id    uuid NOT NULL,
  from_plan_id       uuid NOT NULL,
  target_plan_id     uuid NOT NULL,
  -- amount charged, paise (INR minor units); the webhook must report exactly this
  amount_minor       bigint NOT NULL CHECK (amount_minor > 0),
  currency           char(3) NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  gateway            varchar(16) NOT NULL DEFAULT 'razorpay',
  gateway_order_id   varchar(64) NOT NULL,
  gateway_payment_id varchar(64),
  -- paid_unapplied = payment confirmed but the subscription could not take the plan (e.g. cancelled): manual refund/review
  status             varchar(24) NOT NULL DEFAULT 'pending_payment'
                       CHECK (status IN ('pending_payment','activated','paid_unapplied')),
  requested_by       uuid NOT NULL,
  paid_at            timestamptz,
  activated_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  version            integer NOT NULL DEFAULT 1,
  CONSTRAINT uq_plan_upgrades_order UNIQUE (gateway, gateway_order_id)
);
CREATE INDEX IF NOT EXISTS idx_plan_upgrades_tenant ON subscriptions.plan_upgrades (tenant_id, created_at DESC);
-- one open upgrade per tenant at a time
CREATE UNIQUE INDEX IF NOT EXISTS uq_plan_upgrades_one_pending
  ON subscriptions.plan_upgrades (tenant_id) WHERE status = 'pending_payment';

ALTER TABLE subscriptions.plan_upgrades ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions.plan_upgrades FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON subscriptions.plan_upgrades;
CREATE POLICY tenant_isolation_policy ON subscriptions.plan_upgrades
  USING (tenant_id = tenant.current_tenant_id())
  WITH CHECK (tenant_id = tenant.current_tenant_id());
