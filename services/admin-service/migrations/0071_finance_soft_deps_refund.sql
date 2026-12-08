-- 0071_finance_soft_deps_refund.sql
-- DEF-24 / DEF-25 / DEF-26: finance-service now consumes events from the refund module (refund.disbursement.completed /
-- .reversed -- payouts reach the ledger) in addition to the revenue (demand / write-off / waiver / adjustment) and grant
-- (fund id on the EFT command) events it already depended on. The catalogue (packages/schemas module-catalogue.ts)
-- declares finance -> refund as a SOFT dependency (async/event-driven; finance runs without refund up).
-- Keeps composition.module_registry equal to MODULE_CATALOGUE (module-catalogue-parity).
-- Idempotent: only rewrites the finance row when it differs from the catalogue's soft_deps.
-- ROLLBACK: UPDATE composition.module_registry
--             SET soft_deps = ARRAY['payroll','procurement','grant','billing','citizen','meeting','revenue']::text[]
--           WHERE id = 'finance';
SET lock_timeout = '5s';

BEGIN;

UPDATE composition.module_registry
   SET soft_deps = ARRAY['payroll','procurement','grant','billing','citizen','meeting','revenue','refund']::text[]
 WHERE id = 'finance'
   AND soft_deps IS DISTINCT FROM ARRAY['payroll','procurement','grant','billing','citizen','meeting','revenue','refund']::text[];

COMMIT;
