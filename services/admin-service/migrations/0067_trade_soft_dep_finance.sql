-- 0067_trade_soft_dep_finance.sql
-- DEF-02: trade-service now consumes finance.payment.confirmed (fee payment confirmation), so the catalogue
-- (packages/schemas module-catalogue.ts) declares trade -> finance as a SOFT dependency (async/event-driven; trade
-- works without finance up). Keeps composition.module_registry equal to MODULE_CATALOGUE (module-catalogue-parity).
-- Idempotent: only rewrites the trade row if it does not already carry the dependency.
-- ROLLBACK: UPDATE composition.module_registry SET soft_deps = ARRAY[]::text[] WHERE id = 'trade';
SET lock_timeout = '5s';

UPDATE composition.module_registry
   SET soft_deps = ARRAY['finance']
 WHERE id = 'trade' AND soft_deps IS DISTINCT FROM ARRAY['finance'];
