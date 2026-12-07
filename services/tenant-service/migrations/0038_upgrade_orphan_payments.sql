-- 0038_upgrade_orphan_payments.sql
-- DEF-07: a captured plan_upgrade payment for which no subscriptions.plan_upgrades row exists (dropped initiate,
-- concurrent-request conflict) is recorded here instead of retrying to the DLQ, so money received without service is
-- visible for manual refund. Tenant-scoped, FORCED RLS. Additive + idempotent.
SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS subscriptions.upgrade_orphan_payments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL,
  gateway            varchar(16) NOT NULL DEFAULT 'razorpay',
  gateway_order_id   varchar(64) NOT NULL,
  gateway_payment_id varchar(64) NOT NULL,
  amount_minor       bigint NOT NULL,
  currency           char(3) NOT NULL,
  status             varchar(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open','refunded','resolved')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_upgrade_orphan_payment UNIQUE (gateway, gateway_payment_id)
);
CREATE INDEX IF NOT EXISTS idx_upgrade_orphan_payments_tenant ON subscriptions.upgrade_orphan_payments (tenant_id, created_at DESC);

ALTER TABLE subscriptions.upgrade_orphan_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions.upgrade_orphan_payments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON subscriptions.upgrade_orphan_payments;
CREATE POLICY tenant_isolation_policy ON subscriptions.upgrade_orphan_payments
  USING (tenant_id = tenant.current_tenant_id())
  WITH CHECK (tenant_id = tenant.current_tenant_id());
