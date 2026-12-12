-- Purpose: DEF-49 / GAP-INV-005 - inventory-service now posts inter-store TRANSFERS to finance.gl.post
--          (type inventory_movement, kind 'transfer'). Allow the kind in the stores memorandum and keep the destination store.
-- Rollback: ALTER TABLE gl.stores_valuation_memo DROP COLUMN IF EXISTS to_store_id;
--           ALTER TABLE gl.stores_valuation_memo DROP CONSTRAINT IF EXISTS stores_valuation_memo_kind_check;
--           ALTER TABLE gl.stores_valuation_memo ADD CONSTRAINT stores_valuation_memo_kind_check CHECK (kind IN ('receipt', 'issue'));
-- Affected services: finance-service

SET lock_timeout = '5s';

ALTER TABLE gl.stores_valuation_memo DROP CONSTRAINT IF EXISTS stores_valuation_memo_kind_check;
ALTER TABLE gl.stores_valuation_memo ADD CONSTRAINT stores_valuation_memo_kind_check
  CHECK (kind IN ('receipt', 'issue', 'transfer'));
ALTER TABLE gl.stores_valuation_memo ADD COLUMN IF NOT EXISTS to_store_id uuid;
