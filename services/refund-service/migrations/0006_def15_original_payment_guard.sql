-- Purpose: DEF-15 -- refund must be validated against the real original payment and
-- one payment must not be refundable twice.
--
--  1. refund.original_payments: a local, tenant-scoped projection of revenue-service's
--     `revenue.receipt.captured` event (receiptId, amount). A refund request's
--     original_transaction_ref must be the receiptId of a row here, and the original
--     amount is taken from the row, never from the caller. Fed by
--     modules/requests/payment-consumer.ts via CONSUMED_EVENTS.receiptCaptured.
--  2. Duplicate-refund guard: a partial UNIQUE index allows at most ONE live refund per
--     (tenant, original_transaction_ref). A request that is rejected, withdrawn or
--     reversed no longer occupies the payment, so the citizen can be refunded properly
--     afterwards. Because there is at most one live refund per payment and the refund
--     amount is capped at the payment amount, cumulative over-refund is impossible.
--
-- Pre-existing duplicates would make the unique index impossible; this migration
-- fails loudly (instead of silently picking a winner) so an operator resolves them
-- (reject/withdraw the extra requests) and re-runs.
-- Rollback:
--   DROP INDEX IF EXISTS refund.refund_requests_one_live_per_original_txn;
--   DROP TABLE IF EXISTS refund.original_payments;

SET lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS refund.original_payments (
  tenant_id     uuid        NOT NULL,
  receipt_id    text        NOT NULL,
  amount_minor  bigint      NOT NULL CHECK (amount_minor > 0),
  channel       varchar(32),
  assessee_id   text,
  captured_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, receipt_id)
);

ALTER TABLE refund.original_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE refund.original_payments FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'original_payments' AND schemaname = 'refund' AND policyname = 'tenant_isolation') THEN
    EXECUTE $pol$
      CREATE POLICY tenant_isolation ON refund.original_payments
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $pol$;
  END IF;
END $$;

DO $$
DECLARE dup_count integer;
BEGIN
  SELECT count(*) INTO dup_count FROM (
    SELECT 1 FROM refund.refund_requests
     WHERE status NOT IN ('rejected', 'withdrawn', 'reversed')
     GROUP BY tenant_id, original_transaction_ref HAVING count(*) > 1
  ) d;
  IF dup_count > 0 THEN
    RAISE EXCEPTION 'DEF-15: % original_transaction_ref value(s) already have more than one live refund request; reject or withdraw the duplicates, then re-run this migration', dup_count;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS refund_requests_one_live_per_original_txn
  ON refund.refund_requests (tenant_id, original_transaction_ref)
  WHERE status NOT IN ('rejected', 'withdrawn', 'reversed');
