-- DEF-33: citizen.request.created now has a real emitter (citizen-service), so helpdesk's citizen consumer opens a
-- linked ticket per request (source='citizen', source_ref=<citizen requestId>, idempotent on tenant+source+source_ref).
-- tickets_source_check did not allow 'citizen'. Adds it; every previously allowed value is kept.
-- Rollback: re-add the constraint without 'citizen' (only after no row has source='citizen').
-- Affected services: helpdesk-service (write path: modules/tickets/consumer.ts registerCitizenRequestConsumer)
SET lock_timeout = '5s';

BEGIN;
ALTER TABLE helpdesk.tickets DROP CONSTRAINT IF EXISTS tickets_source_check;
ALTER TABLE helpdesk.tickets ADD CONSTRAINT tickets_source_check
  CHECK (source IS NULL OR source::text = ANY (ARRAY['telephony','crm','catalogue','knowledge_assistant','email/inbox','citizen']::text[]))
  NOT VALID;
-- Validated against all existing rows (final, complete allow-list; every source the code writes).
ALTER TABLE helpdesk.tickets VALIDATE CONSTRAINT tickets_source_check;
COMMIT;
