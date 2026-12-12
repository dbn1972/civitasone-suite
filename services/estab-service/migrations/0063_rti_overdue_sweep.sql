-- 0063: RTI overdue sweep support (DEF-59 / UAT EST-08, CIT-06).
--
-- `estab.rti.overdue` was declared in topics.ts but never emitted. The estab worker now runs a periodic
-- sweep (modules/legal/sweep.ts) that finds pending RTI requests past their statutory deadline and emits
-- the event once per request.
--
--  * overdue_notified_at: idempotency stamp. The sweep claims a request with
--    UPDATE ... WHERE overdue_notified_at IS NULL RETURNING in the same transaction that enqueues the
--    event, so concurrent or repeated sweeps emit exactly once per request.
--  * partial index so the sweep scans only candidate rows.
--  * SELECT-only platform-bypass policy (GUC app.platform_bypass, set only by the trusted sweep) so the
--    sweep can discover which tenants have overdue requests; every write stays tenant-scoped (same
--    pattern as billing 0027).
--
-- Additive + idempotent. Rollback:
--   DROP POLICY IF EXISTS platform_bypass_read_policy ON legal.estab_rti_requests;
--   DROP INDEX IF EXISTS legal.idx_estab_rti_overdue_sweep;
--   ALTER TABLE legal.estab_rti_requests DROP COLUMN IF EXISTS overdue_notified_at;
-- Affected services: estab-service

SET lock_timeout = '5s';

ALTER TABLE legal.estab_rti_requests ADD COLUMN IF NOT EXISTS overdue_notified_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_estab_rti_overdue_sweep
  ON legal.estab_rti_requests (deadline)
  WHERE status = 'pending' AND overdue_notified_at IS NULL;

DROP POLICY IF EXISTS platform_bypass_read_policy ON legal.estab_rti_requests;
CREATE POLICY platform_bypass_read_policy ON legal.estab_rti_requests
  FOR SELECT USING (current_setting('app.platform_bypass', true) = 'true');
