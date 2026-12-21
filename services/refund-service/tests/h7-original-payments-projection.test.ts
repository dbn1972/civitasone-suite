/**
 * H7 regression: refund.original_payments must be populated, otherwise every refund create
 * answers 422 ORIGINAL_PAYMENT_NOT_FOUND (DEF-15 guard).
 *
 *  1. Live path: a real-shaped `revenue.receipt.captured` event (the exact payload revenue-service's
 *     collection + bbps consumers emit) is projected by refund-service's consumer, and a refund create
 *     then succeeds (202, no 422).
 *  2. Historical path: scripts/ops/backfill-refund-original-payments.mjs projects pre-existing receipts
 *     (rows that never produced a delivered event): dry-run writes nothing, apply is idempotent,
 *     reversed / malformed receipts are skipped, tenants stay isolated, and a refund create then succeeds.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { registerRequestConsumers } from "../src/modules/requests/consumer.js";
import { hdr, drainQueue, waitFor, TENANT_A, TENANT_B, ACTOR_A } from "./support.js";
// @ts-expect-error plain ESM script helper (no types)
import { backfillOriginalPayments } from "../../../scripts/ops/lib/refund-payments-backfill.mjs";

let app: FastifyInstance;
// Independent connections for the backfill (it opens its own scoped transactions, like the real script).
const dsn = process.env.DATABASE_URL!;
const source = postgres(dsn, { max: 1, onnotice: () => {} });
const target = postgres(dsn, { max: 1, onnotice: () => {} });

const USER = ["refund_user"];
const createPayload = (ref: string, over: Record<string, unknown> = {}) => ({
  applicantName: "Ramesh Kumar",
  applicantPhone: "9876543210",
  originalServiceType: "trade_licence",
  originalTransactionRef: ref,
  refundAmountMinor: "50000",
  refundReason: "overpayment",
  ...over,
});
const createRefund = (ref: string, tenant = TENANT_A, over: Record<string, unknown> = {}) =>
  app.inject({ method: "POST", url: "/v1/refund/requests", headers: hdr(ACTOR_A, tenant, USER), payload: createPayload(ref, over) });

/** Stand-in for revenue's collection.receipts (only the columns the backfill reads), FORCE RLS like the real one. */
async function setupReceipts(): Promise<void> {
  await sqlClient.unsafe(`CREATE SCHEMA IF NOT EXISTS collection`);
  await sqlClient.unsafe(`CREATE TABLE IF NOT EXISTS collection.receipts (
    id uuid PRIMARY KEY, tenant_id uuid NOT NULL, assessee_id uuid NOT NULL, amount_minor bigint NOT NULL,
    channel varchar(16) NOT NULL, status varchar(16) NOT NULL DEFAULT 'captured', created_at timestamptz NOT NULL DEFAULT now())`);
  await sqlClient.unsafe(`ALTER TABLE collection.receipts ENABLE ROW LEVEL SECURITY`);
  await sqlClient.unsafe(`ALTER TABLE collection.receipts FORCE ROW LEVEL SECURITY`);
  await sqlClient.unsafe(`DROP POLICY IF EXISTS tenant_isolation ON collection.receipts`);
  await sqlClient.unsafe(`CREATE POLICY tenant_isolation ON collection.receipts
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)`);
}
async function insertReceipt(tenantId: string, status = "captured", amount = "250000"): Promise<string> {
  const id = randomUUID();
  await source.begin(async (tx) => {
    await tx`select set_config('app.tenant_id', ${tenantId}, true)`;
    await tx`insert into collection.receipts (id, tenant_id, assessee_id, amount_minor, channel, status)
             values (${id}::uuid, ${tenantId}::uuid, ${randomUUID()}::uuid, ${amount}::bigint, 'counter', ${status})`;
  });
  return id;
}
async function projected(tenantId: string, receiptId: string): Promise<boolean> {
  const rows = await target.begin(async (tx) => {
    await tx`select set_config('app.tenant_id', ${tenantId}, true)`;
    return tx`select 1 from refund.original_payments where tenant_id = ${tenantId}::uuid and receipt_id = ${receiptId}`;
  });
  return rows.length === 1;
}

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  registerRequestConsumers(queue);
  await queue.start();
  await setupReceipts();
});
afterAll(async () => {
  await sqlClient.unsafe(`DROP TABLE IF EXISTS collection.receipts`);
  await source.end();
  await target.end();
  await app.close();
  await sqlClient.end();
});

describe("H7 live path: revenue.receipt.captured -> refund.original_payments -> refund create", () => {
  it("projects the exact payload revenue-service emits, and a refund create then succeeds (no 422)", async () => {
    const receiptId = randomUUID(); // revenue emits receipts.id (a uuid) as receiptId
    // Before the event: nothing to refund against.
    const before = await createRefund(receiptId);
    expect(before.statusCode).toBe(422);
    expect(before.json().code).toBe("ORIGINAL_PAYMENT_NOT_FOUND");

    // Payload shape copied from revenue-service collection/consumer.ts (receiptCaptured enqueue); amountMinor is a string.
    await queue.publish("revenue.receipt.captured", {
      messageId: randomUUID(),
      type: "revenue.receipt.captured",
      tenantId: TENANT_A,
      actorId: ACTOR_A,
      correlationId: randomUUID(),
      schemaVersion: "1.0",
      payload: { receiptId, receiptNo: "RCT-2026-27-00000001", assesseeId: randomUUID(), demandId: randomUUID(), amountMinor: "250000", channel: "counter" },
    });
    await drainQueue();
    expect(await projected(TENANT_A, receiptId)).toBe(true);

    const res = await createRefund(receiptId);
    expect(res.statusCode).toBe(202);
  });
});

describe("H7 backfill: historical receipts -> refund.original_payments", () => {
  it("dry-run writes nothing; apply projects captured receipts only; re-run is a no-op; tenants isolated; refund then works", async () => {
    const good = await insertReceipt(TENANT_A);
    const reconciled = await insertReceipt(TENANT_A, "reconciled", "99900");
    const reversed = await insertReceipt(TENANT_A, "reversed");
    const zero = await insertReceipt(TENANT_A, "captured", "0");
    const otherTenant = await insertReceipt(TENANT_B);

    // Without the projection the refund is refused: this is the H7 symptom.
    expect((await createRefund(good)).statusCode).toBe(422);

    const dry = await backfillOriginalPayments({ source, target, tenantIds: [TENANT_A, TENANT_B], dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.inserted).toBeGreaterThanOrEqual(3); // good + reconciled + otherTenant would be inserted
    expect(await projected(TENANT_A, good)).toBe(false);

    const applied = await backfillOriginalPayments({ source, target, tenantIds: [TENANT_A, TENANT_B], dryRun: false });
    expect(applied.inserted).toBe(dry.inserted);
    expect(applied.invalid).toBeGreaterThanOrEqual(1); // the zero-amount receipt
    expect(await projected(TENANT_A, good)).toBe(true);
    expect(await projected(TENANT_A, reconciled)).toBe(true);
    expect(await projected(TENANT_B, otherTenant)).toBe(true);
    expect(await projected(TENANT_A, reversed)).toBe(false); // reversed: nothing to refund
    expect(await projected(TENANT_A, zero)).toBe(false); // malformed: consumer would ignore it too
    expect(await projected(TENANT_A, otherTenant)).toBe(false); // tenant isolation

    const again = await backfillOriginalPayments({ source, target, tenantIds: [TENANT_A, TENANT_B], dryRun: false });
    expect(again.inserted).toBe(0);
    expect(again.alreadyProjected).toBeGreaterThanOrEqual(3);

    // The refund guard now passes and takes the amount from the receipt, not the caller.
    const ok = await createRefund(good);
    expect(ok.statusCode).toBe(202);
    await waitFor(async () => {
      const list = await app.inject({ method: "GET", url: "/v1/refund/requests?pageSize=100", headers: hdr(ACTOR_A, TENANT_A, USER) });
      return (list.json().data as Array<{ originalTransactionRef: string }>).some((r) => r.originalTransactionRef === good);
    });
    // And a tenant-B caller cannot ride on tenant A's receipt.
    expect((await createRefund(reconciled, TENANT_B)).statusCode).toBe(422);
  });
});
