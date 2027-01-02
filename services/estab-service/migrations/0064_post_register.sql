-- 0064: Establishment post-register — sanctioned-strength control (posts, not people).
--
-- New PG schema `posts`:
--   posts.cadres             cadre master (Group B Ministerial, Group C, ...)
--   posts.sanctioned_posts   one sanction line = N identical posts, with an effective period
--   posts.post_proposals     maker-checker queue: create / abolish / convert / upgrade / downgrade / temporary
--   posts.post_filled_counts caller-supplied filled-strength series (hrms incumbency wiring is a follow-up)
--   posts.rosters            reservation roster per cadre (200-point / 100-point / 13-point)
--   posts.roster_points      roster point -> reservation category, with fill / backlog / carry-forward state
--
-- Money: BIGINT paise (annual cost per post). Every table: ENABLE + FORCE RLS on app.tenant_id.
-- Additive + idempotent. Rollback: DROP SCHEMA posts CASCADE;  (only if never populated)

SET lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS posts;

CREATE TABLE IF NOT EXISTS posts.cadres (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL,
  code          VARCHAR(32) NOT NULL,
  name          TEXT NOT NULL,
  service_group VARCHAR(24) NOT NULL,
  status        VARCHAR(16) NOT NULL DEFAULT 'active',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by    UUID NOT NULL,
  CONSTRAINT chk_post_cadre_group  CHECK (service_group IN ('Group A','Group B','Group C','Group D')),
  CONSTRAINT chk_post_cadre_status CHECK (status IN ('active','inactive')),
  CONSTRAINT uq_post_cadre_code UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS posts.sanctioned_posts (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID NOT NULL,
  post_number            VARCHAR(48) NOT NULL,
  cadre_id               UUID NOT NULL REFERENCES posts.cadres(id),
  designation            TEXT NOT NULL,
  pay_level              VARCHAR(16) NOT NULL,
  org_unit               TEXT NOT NULL,
  office                 TEXT NOT NULL,
  sanctioned_count       INTEGER NOT NULL,
  post_type              VARCHAR(16) NOT NULL DEFAULT 'permanent',
  status                 VARCHAR(16) NOT NULL DEFAULT 'active',
  sanction_order_ref     TEXT NOT NULL,
  sanction_order_date    DATE NOT NULL,
  effective_from         DATE NOT NULL,
  effective_to           DATE,
  supersedes_post_id     UUID,
  end_reason             VARCHAR(24),
  annual_pay_paise       BIGINT NOT NULL DEFAULT 0,
  annual_allowances_paise BIGINT NOT NULL DEFAULT 0,
  cost_basis             TEXT,
  version                INTEGER NOT NULL DEFAULT 1,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by             UUID NOT NULL,
  updated_by             UUID NOT NULL,
  CONSTRAINT chk_sp_count     CHECK (sanctioned_count > 0),
  CONSTRAINT chk_sp_type      CHECK (post_type IN ('permanent','temporary')),
  CONSTRAINT chk_sp_status    CHECK (status IN ('active','abolished','converted','upgraded','downgraded','lapsed')),
  CONSTRAINT chk_sp_period    CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CONSTRAINT chk_sp_temp_end  CHECK (post_type <> 'temporary' OR effective_to IS NOT NULL),
  CONSTRAINT chk_sp_cost      CHECK (annual_pay_paise >= 0 AND annual_allowances_paise >= 0),
  CONSTRAINT uq_sp_number UNIQUE (tenant_id, post_number)
);
CREATE INDEX IF NOT EXISTS idx_sp_tenant_period ON posts.sanctioned_posts (tenant_id, effective_from, effective_to);
CREATE INDEX IF NOT EXISTS idx_sp_tenant_cadre  ON posts.sanctioned_posts (tenant_id, cadre_id);

CREATE TABLE IF NOT EXISTS posts.post_proposals (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL,
  action_type        VARCHAR(16) NOT NULL,
  target_post_id     UUID,
  new_post_id        UUID,
  payload            JSONB NOT NULL,
  sanction_order_ref TEXT NOT NULL,
  effective_date     DATE NOT NULL,
  status             VARCHAR(16) NOT NULL DEFAULT 'pending',
  proposed_by        UUID NOT NULL,
  proposed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_by         UUID,
  decided_at         TIMESTAMPTZ,
  decision_remarks   TEXT,
  CONSTRAINT chk_pp_action CHECK (action_type IN ('create','abolish','convert','upgrade','downgrade','temporary')),
  CONSTRAINT chk_pp_status CHECK (status IN ('pending','approved','rejected')),
  CONSTRAINT chk_pp_decider CHECK (decided_by IS NULL OR decided_by <> proposed_by)
);
-- A decided proposal must record its decider (and a pending one must not have one).
ALTER TABLE posts.post_proposals DROP CONSTRAINT IF EXISTS chk_pp_decided_by_set;
ALTER TABLE posts.post_proposals ADD CONSTRAINT chk_pp_decided_by_set CHECK ((status = 'pending') = (decided_by IS NULL));
CREATE INDEX IF NOT EXISTS idx_pp_tenant_status ON posts.post_proposals (tenant_id, status);

CREATE TABLE IF NOT EXISTS posts.post_filled_counts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL,
  post_id       UUID NOT NULL REFERENCES posts.sanctioned_posts(id),
  as_of_date    DATE NOT NULL,
  filled_count  INTEGER NOT NULL,
  source        VARCHAR(16) NOT NULL DEFAULT 'manual',
  reported_by   UUID NOT NULL,
  reported_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_pfc_count  CHECK (filled_count >= 0),
  CONSTRAINT chk_pfc_source CHECK (source IN ('manual','hrms')),
  CONSTRAINT uq_pfc UNIQUE (post_id, as_of_date)
);

CREATE TABLE IF NOT EXISTS posts.rosters (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL,
  cadre_id      UUID NOT NULL REFERENCES posts.cadres(id),
  name          TEXT NOT NULL,
  model         VARCHAR(16) NOT NULL,
  total_points  INTEGER NOT NULL,
  status        VARCHAR(16) NOT NULL DEFAULT 'active',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by    UUID NOT NULL,
  CONSTRAINT chk_roster_model  CHECK (model IN ('200_point','100_point','13_point')),
  CONSTRAINT chk_roster_points CHECK (total_points > 0),
  CONSTRAINT uq_roster_cadre_name UNIQUE (tenant_id, cadre_id, name)
);

CREATE TABLE IF NOT EXISTS posts.roster_points (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL,
  roster_id           UUID NOT NULL REFERENCES posts.rosters(id),
  point_no            INTEGER NOT NULL,
  category            VARCHAR(8) NOT NULL,
  status              VARCHAR(20) NOT NULL DEFAULT 'vacant',
  post_id             UUID,
  incumbent_ref       TEXT,
  filled_on           DATE,
  carried_from_year   INTEGER,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by          UUID,
  CONSTRAINT chk_rp_category CHECK (category IN ('UR','SC','ST','OBC','EWS')),
  CONSTRAINT chk_rp_status   CHECK (status IN ('vacant','filled','backlog','carried_forward')),
  CONSTRAINT uq_rp_point UNIQUE (roster_id, point_no)
);

ALTER TABLE posts.cadres ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts.cadres FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON posts.cadres;
CREATE POLICY tenant_isolation_policy ON posts.cadres
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE posts.sanctioned_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts.sanctioned_posts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON posts.sanctioned_posts;
CREATE POLICY tenant_isolation_policy ON posts.sanctioned_posts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE posts.post_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts.post_proposals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON posts.post_proposals;
CREATE POLICY tenant_isolation_policy ON posts.post_proposals
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE posts.post_filled_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts.post_filled_counts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON posts.post_filled_counts;
CREATE POLICY tenant_isolation_policy ON posts.post_filled_counts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE posts.rosters ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts.rosters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON posts.rosters;
CREATE POLICY tenant_isolation_policy ON posts.rosters
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE posts.roster_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts.roster_points FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON posts.roster_points;
CREATE POLICY tenant_isolation_policy ON posts.roster_points
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- PERF-002: every RLS tenant table needs an index led by tenant_id.
CREATE INDEX IF NOT EXISTS idx_post_filled_counts_tenant ON posts.post_filled_counts (tenant_id, post_id, as_of_date);
CREATE INDEX IF NOT EXISTS idx_post_roster_points_tenant ON posts.roster_points (tenant_id, roster_id, point_no);

-- ─── Grants (runtime role; same pattern as 0050_booking) ─────────────────────
GRANT USAGE ON SCHEMA posts TO estab_svc;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA posts TO estab_svc;
