-- 0003_transfer_lifecycle.sql — SmartTransfer M02+: the transfer lifecycle write paths
-- (request -> preference/draw -> scenario/run -> assignment -> order -> relieving -> joining -> appeal).
--
-- Additive only: every 0001 table keeps its columns; this adds the columns the lifecycle
-- genuinely needs plus two new tables (draws, order_sequences). Idempotent (IF NOT EXISTS).
-- Kept in lockstep with src/modules/movement/schema.ts (Drizzle). No money columns.
SET lock_timeout = '5s';

-- Requests: movement-type dimension, initiation channel, frozen profile/target/terms, eligibility verdict.
ALTER TABLE smarttransfer.requests
  ADD COLUMN IF NOT EXISTS movement_kind      varchar(24) NOT NULL DEFAULT 'inter_district',
  ADD COLUMN IF NOT EXISTS initiation         varchar(16) NOT NULL DEFAULT 'self',
  ADD COLUMN IF NOT EXISTS reason_code        varchar(64),
  ADD COLUMN IF NOT EXISTS required_authority varchar(32),
  ADD COLUMN IF NOT EXISTS details            jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS eligibility        jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS requests_employee_cycle_active_uq
  ON smarttransfer.requests (cycle_id, employee_id) WHERE status <> 'withdrawn';

ALTER TABLE smarttransfer.preferences
  ADD COLUMN IF NOT EXISTS counselling jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS preferences_employee_cycle_uq
  ON smarttransfer.preferences (cycle_id, employee_id);

ALTER TABLE smarttransfer.scenarios
  ADD COLUMN IF NOT EXISTS params jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE smarttransfer.runs
  ADD COLUMN IF NOT EXISTS result     jsonb,
  ADD COLUMN IF NOT EXISTS error_code varchar(64);

ALTER TABLE smarttransfer.assignments
  ADD COLUMN IF NOT EXISTS request_id      uuid,
  ADD COLUMN IF NOT EXISTS rank            integer,
  ADD COLUMN IF NOT EXISTS source          varchar(16) NOT NULL DEFAULT 'solver',
  ADD COLUMN IF NOT EXISTS overridden      boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS override_reason varchar(64);
CREATE INDEX IF NOT EXISTS assignments_request_idx ON smarttransfer.assignments (request_id);

ALTER TABLE smarttransfer.orders
  ADD COLUMN IF NOT EXISTS request_id          uuid,
  ADD COLUMN IF NOT EXISTS post_id             uuid,
  ADD COLUMN IF NOT EXISTS movement_kind       varchar(24),
  ADD COLUMN IF NOT EXISTS required_authority  varchar(32),
  ADD COLUMN IF NOT EXISTS effective_date      date,
  ADD COLUMN IF NOT EXISTS maker_id            uuid,
  ADD COLUMN IF NOT EXISTS approved_by         uuid,
  ADD COLUMN IF NOT EXISTS approved_at         timestamptz,
  ADD COLUMN IF NOT EXISTS issued_at           timestamptz,
  ADD COLUMN IF NOT EXISTS terms               jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS supersedes_order_id uuid,
  ADD COLUMN IF NOT EXISTS reason_code         varchar(64);
CREATE UNIQUE INDEX IF NOT EXISTS orders_number_uq
  ON smarttransfer.orders (tenant_id, order_number) WHERE order_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orders_assignment_live_uq
  ON smarttransfer.orders (assignment_id) WHERE status NOT IN ('cancelled', 'rejected', 'superseded');

ALTER TABLE smarttransfer.relieving_records ADD COLUMN IF NOT EXISTS data jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE smarttransfer.joining_records   ADD COLUMN IF NOT EXISTS data jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE smarttransfer.appeals
  ADD COLUMN IF NOT EXISTS statement         text,
  ADD COLUMN IF NOT EXISTS outcome           varchar(16),
  ADD COLUMN IF NOT EXISTS reason_code       varchar(64),
  ADD COLUMN IF NOT EXISTS decided_by        uuid,
  ADD COLUMN IF NOT EXISTS decided_at        timestamptz,
  ADD COLUMN IF NOT EXISTS modified_post_id  uuid,
  ADD COLUMN IF NOT EXISTS resulting_order_id uuid;

ALTER TABLE smarttransfer.evidence ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Draw / lottery for contested posts. The seed + candidate list + algorithm are stored so the draw
-- is reproducible byte-for-byte; one draw per (cycle, post) — a re-draw is refused, never silently rerun.
CREATE TABLE IF NOT EXISTS smarttransfer.draws (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  jurisdiction_unit_id uuid,
  status               varchar(32) NOT NULL DEFAULT 'completed',
  cycle_id             uuid NOT NULL,
  post_id              uuid NOT NULL,
  vacancies            integer NOT NULL,
  seed                 integer NOT NULL,
  algorithm            varchar(48) NOT NULL,
  candidates           jsonb NOT NULL,
  winners              jsonb NOT NULL,
  result_hash          varchar(128) NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  created_by           uuid NOT NULL,
  updated_by           uuid NOT NULL,
  version              integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS draws_tenant_idx ON smarttransfer.draws (tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS draws_cycle_post_uq ON smarttransfer.draws (cycle_id, post_id);

-- Gap-free-per-scope order number counter (prefix + financial year).
CREATE TABLE IF NOT EXISTS smarttransfer.order_sequences (
  tenant_id  uuid NOT NULL,
  scope      varchar(64) NOT NULL,
  last_value integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, scope)
);

-- RLS: literal per-table statements (not a DO/EXECUTE format loop) so the SEC-010 static guard
-- (scripts/ci/tenant-table-rls-guard.mjs) can verify ENABLE + FORCE + CREATE POLICY in this file.
-- Policy name is `tenant_isolation` to match 0001_init.sql and the runtime rls-security.test.ts
-- (which asserts policyname='tenant_isolation' from pg_class); any stray `tenant_isolation_policy`
-- is dropped so a re-run never leaves two equivalent policies.

ALTER TABLE smarttransfer.draws ENABLE ROW LEVEL SECURITY;
ALTER TABLE smarttransfer.draws FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON smarttransfer.draws;
DROP POLICY IF EXISTS tenant_isolation_policy ON smarttransfer.draws;
CREATE POLICY tenant_isolation ON smarttransfer.draws
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE smarttransfer.order_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE smarttransfer.order_sequences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON smarttransfer.order_sequences;
DROP POLICY IF EXISTS tenant_isolation_policy ON smarttransfer.order_sequences;
CREATE POLICY tenant_isolation ON smarttransfer.order_sequences
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
