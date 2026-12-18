-- Purpose: Add CHECK constraints on remaining status/type columns lacking them (follow-up to 0010_check_constraints_status_columns.sql)
-- Rollback: DROP each CHECK constraint by name (ALTER TABLE ... DROP CONSTRAINT IF EXISTS ...)
-- Affected services: crm-service

SET lock_timeout = '5s';

-- ============================================================================
-- crm.deals.stage — NO static CHECK (superseded by 0087_deals_stage_dynamic.sql)
-- Stage names are per-pipeline and admin-configurable (0015/0018/0086), validated in the
-- application layer (deals/routes.ts, stage-gate.ts::findStage). A fixed
-- (Lead,Proposal,Negotiation,Won,Lost) CHECK blocks real pipeline stages and, on
-- a populated DB, its VALIDATE aborted the whole migration tail (stuck before 0087).
-- This used to ADD + VALIDATE deals_stage_check; it now only removes any legacy copy so a
-- full-directory replay never re-adds or validates it. 0087 repeats the DROP (idempotent).
-- ============================================================================
ALTER TABLE crm.deals DROP CONSTRAINT IF EXISTS deals_stage_check;

-- ============================================================================
-- NOTE: crm.deals.status — already constrained by deals_status_check (0010)
-- covering ('active','won','lost','cancelled','deleted'). Nothing to add.
-- ============================================================================

-- ============================================================================
-- NOTE: crm.activities.status — already constrained by
-- activities_status_check (0010) covering ('open','completed','cancelled').
-- Nothing to add.
-- ============================================================================

-- ============================================================================
-- NOTE: crm.activities.type — already constrained by
-- activities_type_check (0010) covering
-- ('call','meeting','email','task','note','complaint'). Nothing to add.
-- ============================================================================

-- ============================================================================
-- NOTE: crm.accounts.status — already constrained by
-- accounts_status_check (0010) covering ('active','inactive','churned').
-- Nothing to add.
-- ============================================================================

-- ============================================================================
-- NOTE: crm.contacts.status — already constrained by
-- contacts_status_check (0010) covering ('active','inactive','deleted').
-- Nothing to add.
-- ============================================================================

-- ============================================================================
-- NOTE: crm.contacts.lead_status — already constrained by
-- contacts_lead_status_check (0010) covering
-- ('new','contacted','qualified','unqualified','converted'). Nothing to add.
-- ============================================================================

-- ============================================================================
-- NOTE: crm.contacts.lead_source — free-form varchar(64), not validated via
-- zod enum. Not a state machine column. Skipped.
-- ============================================================================

-- ============================================================================
-- VALIDATE all constraints (separate pass for production safety)
-- ============================================================================
-- (deals_stage_check intentionally not validated/re-added; see top of file and 0087)
