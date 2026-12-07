-- 0068_vendor_soft_dep_finance.sql
-- DEF-03: vendor-service now consumes finance.payment.confirmed (licence-fee payment confirmation), so the catalogue
-- (packages/schemas module-catalogue.ts) declares vendor -> finance as a SOFT dependency (async/event-driven; vendor
-- works without finance up). Keeps composition.module_registry equal to MODULE_CATALOGUE (module-catalogue-parity).
-- Idempotent: only rewrites the vendor row if it does not already carry the dependency.
-- ROLLBACK: UPDATE composition.module_registry SET soft_deps = ARRAY[]::text[] WHERE id = 'vendor';
SET lock_timeout = '5s';

UPDATE composition.module_registry
   SET soft_deps = ARRAY['finance']
 WHERE id = 'vendor' AND soft_deps IS DISTINCT FROM ARRAY['finance'];
