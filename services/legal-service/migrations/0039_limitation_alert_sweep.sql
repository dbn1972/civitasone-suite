-- 0039: limitation-period alert sweep support (DEF-58 / UAT CON-09).
--
-- Limitation rules store scheduled 30/15/7-day alert dates, but nothing ever raised them: there was no
-- scheduled sweep. The legal worker now runs one (modules/limitations/sweep.ts) that alerts on active
-- rules whose statutory deadline is approaching (<= 30 days) and emits `legal.limitation.alert`.
--
--  * alert_stage: idempotency stamp, 0 = none, 1 = 30d, 2 = 15d, 3 = 7d alerted. The sweep claims a rule
--    with UPDATE ... WHERE alert_stage < :stage RETURNING in the same transaction that enqueues the
--    event, so each threshold fires exactly once per rule even across repeated/concurrent sweeps.
--  * partial index so the sweep scans only candidate rows.
--  * SELECT-only platform-bypass policy (GUC app.platform_bypass, set only by the trusted sweep) so the
--    sweep can discover which tenants have approaching deadlines; every write stays tenant-scoped
--    (same pattern as estab 0063 / billing 0027).
--
-- Additive + idempotent. Rollback:
--   DROP POLICY IF EXISTS platform_bypass_read_policy ON limitations.limitation_rules;
--   DROP INDEX IF EXISTS limitations.idx_limitation_rules_alert_sweep;
--   ALTER TABLE limitations.limitation_rules DROP COLUMN IF EXISTS alert_stage;
-- Affected services: legal-service

SET lock_timeout = '5s';

ALTER TABLE limitations.limitation_rules ADD COLUMN IF NOT EXISTS alert_stage smallint NOT NULL DEFAULT 0;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_limitation_rules_alert_stage') THEN
    ALTER TABLE limitations.limitation_rules
      ADD CONSTRAINT chk_limitation_rules_alert_stage CHECK (alert_stage BETWEEN 0 AND 3);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_limitation_rules_alert_sweep
  ON limitations.limitation_rules (deadline)
  WHERE status = 'active' AND alert_stage < 3;

DROP POLICY IF EXISTS platform_bypass_read_policy ON limitations.limitation_rules;
CREATE POLICY platform_bypass_read_policy ON limitations.limitation_rules
  FOR SELECT USING (current_setting('app.platform_bypass', true) = 'true');
