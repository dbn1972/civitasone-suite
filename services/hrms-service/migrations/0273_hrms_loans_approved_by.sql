-- 0273: employee.hrms_loans.approved_by -- loan maker-checker (HRMS UAT defect D2).
--
-- A staff loan used to be inserted straight into status 'active' with the full
-- amount disbursed by its creator. Lifecycle is now pending -> approved (by a
-- DIFFERENT actor; approved_by records who) -> active (disbursed). Mirrors
-- hrms_salary_advances.approved_by. status stays varchar(16) (no CHECK), the
-- new value 'approved' needs no DDL.
--
-- Additive and idempotent; existing rows (already 'active') are unaffected.
-- Rollback: ALTER TABLE employee.hrms_loans DROP COLUMN IF EXISTS approved_by;
SET lock_timeout = '5s';

ALTER TABLE employee.hrms_loans ADD COLUMN IF NOT EXISTS approved_by uuid;
