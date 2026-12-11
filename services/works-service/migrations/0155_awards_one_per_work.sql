-- Purpose: WRK-N1 — exactly ONE award per work. The route (tender/routes.ts) and consumer refuse a second award; this
--          index is the race-proof backstop (two requests that both pass the route read).
--          Existing data: if a tenant ALREADY holds duplicate awards for a work (the defect this closes), the index
--          cannot be built without deleting money-bearing rows (bills reference award_id), so it is skipped with a
--          WARNING and the duplicates must be resolved by an operator, then this migration re-run.
-- Rollback: DROP INDEX IF EXISTS works.uq_awards_one_per_work;
-- Affected services: works-service (tender module)

SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM works.awards GROUP BY tenant_id, work_id HAVING count(*) > 1) THEN
    RAISE WARNING 'works.awards holds duplicate (tenant_id, work_id) rows; uq_awards_one_per_work NOT created - resolve duplicates and re-run 0155';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_awards_one_per_work ON works.awards (tenant_id, work_id);
  END IF;
END
$$;
