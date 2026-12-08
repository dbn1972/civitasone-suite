-- 0070_contract_soft_dep_legal.sql
-- DEF-32: contract-service now consumes legal.contract_review.cleared (legal clearance gate on contract activation), so the
-- catalogue (packages/schemas module-catalogue.ts) declares contract -> legal as a SOFT dependency (async/event-driven;
-- contract starts without legal, but a high-value contract cannot be activated without a cleared review where legal exists).
-- Keeps composition.module_registry equal to MODULE_CATALOGUE (module-catalogue-parity).
-- Idempotent. ROLLBACK: UPDATE composition.module_registry SET soft_deps = ARRAY[]::text[] WHERE id = 'contract';
SET lock_timeout = '5s';

UPDATE composition.module_registry
   SET soft_deps = ARRAY['legal']
 WHERE id = 'contract' AND soft_deps IS DISTINCT FROM ARRAY['legal'];
