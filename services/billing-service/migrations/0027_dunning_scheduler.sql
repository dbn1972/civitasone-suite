-- DEF-29: billing dunning scheduler support.
--  * invoice_id on dunning attempts: a dunning track is per (subscription, overdue invoice), so a later
--    overdue invoice starts a fresh track instead of being blocked by an old terminal attempt.
--  * unique attempt per (subscription, invoice, attempt_number): concurrent sweeps cannot double-queue a retry.
--  * SELECT-only platform-bypass policy on subscriptions.billing_subscriptions (GUC app.platform_bypass, set only
--    by the trusted dunning sweep) so the scheduler can discover tenants; every write stays tenant-scoped.
-- Idempotent. Rollback: DROP POLICY platform_bypass_read_policy ON subscriptions.billing_subscriptions;
--   DROP INDEX payments.uq_dunning_attempt; ALTER TABLE payments.billing_dunning_attempts DROP COLUMN invoice_id;
-- Affected services: billing-service

SET lock_timeout = '5s';

ALTER TABLE payments.billing_dunning_attempts ADD COLUMN IF NOT EXISTS invoice_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uq_dunning_attempt
  ON payments.billing_dunning_attempts (subscription_id, invoice_id, attempt_number)
  WHERE invoice_id IS NOT NULL;

DROP POLICY IF EXISTS platform_bypass_read_policy ON subscriptions.billing_subscriptions;
CREATE POLICY platform_bypass_read_policy ON subscriptions.billing_subscriptions
  FOR SELECT USING (current_setting('app.platform_bypass', true) = 'true');
