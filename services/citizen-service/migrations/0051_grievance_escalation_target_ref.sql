-- citizen-service migration 0051 - CIT-SELF: every grievance escalation carries a routing target.
--
-- grievance.citizen_escalations.escalated_to is a nullable uuid (a named officer) and was left
-- empty for most escalations. escalated_to_ref records the department queue the escalation is
-- routed to, so a queued (unassigned) grievance still has a target. Nullable: historic rows stay valid.
--
-- Additive + idempotent. DDL only.
ALTER TABLE grievance.citizen_escalations
  ADD COLUMN IF NOT EXISTS escalated_to_ref text;
