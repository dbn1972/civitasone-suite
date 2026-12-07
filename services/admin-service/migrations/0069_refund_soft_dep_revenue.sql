-- 0069_refund_soft_dep_revenue.sql
-- DEF-15: refund-service now consumes revenue.receipt.captured (original-payment projection used to validate refund
-- requests), so the catalogue (packages/schemas module-catalogue.ts) declares refund -> revenue as a SOFT dependency
-- (async/event-driven; refund starts without revenue, but cannot validate/raise a refund until receipts have arrived).
-- Keeps composition.module_registry equal to MODULE_CATALOGUE (module-catalogue-parity).
-- Idempotent: only rewrites the refund row if it does not already carry the dependency.
-- ROLLBACK: UPDATE composition.module_registry SET soft_deps = ARRAY[]::text[] WHERE id = 'refund';
SET lock_timeout = '5s';

UPDATE composition.module_registry
   SET soft_deps = ARRAY['revenue']
 WHERE id = 'refund' AND soft_deps IS DISTINCT FROM ARRAY['revenue'];
