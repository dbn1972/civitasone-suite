/**
 * BBPS Biller adapter schema — biller registration & transaction log.
 *
 * PG schema: `bbps`
 * _Requirements: SVC-134_
 */
import {
  pgSchema, uuid, text, integer, varchar, timestamp, bigint, boolean, uniqueIndex,
} from "drizzle-orm/pg-core";

export const bbpsSchema = pgSchema("bbps");

export const billerConfig = bbpsSchema.table("biller_config", {
  id:             uuid("id").primaryKey().defaultRandom(),
  tenantId:       uuid("tenant_id").notNull(),
  billerCode:     varchar("biller_code", { length: 32 }).notNull(),
  billerName:     text("biller_name").notNull(),
  billerCategory: varchar("biller_category", { length: 32 }).notNull(), // municipal_tax, water
  apiEndpoint:    text("api_endpoint"),
  isActive:       boolean("is_active").notNull().default(true),
  createdAt:      timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  version:        integer("version").notNull().default(1),
});

export const bbpsTransactions = bbpsSchema.table("bbps_transactions", {
  id:             uuid("id").primaryKey().defaultRandom(),
  tenantId:       uuid("tenant_id").notNull(),
  bbpsTxnId:      varchar("bbps_txn_id", { length: 64 }).notNull(),
  assesseeId:     uuid("assessee_id"),
  amountMinor:    bigint("amount_minor", { mode: "bigint" }).notNull(),
  channel:        varchar("channel", { length: 16 }).notNull(),
  status:         varchar("status", { length: 16 }).notNull().default("pending"), // pending, success, failed
  receiptId:      uuid("receipt_id"),
  // GAP-REVENUE-BBPS-02: request status read model keyed by the queue messageId
  // returned to the client, so GET /v1/revenue/bbps/requests/:messageId can
  // report the outcome of a fire-and-forget fetch/pay request.
  messageId:      uuid("message_id"),
  failureReason:  text("failure_reason"),
  requestType:    varchar("request_type", { length: 16 }), // fetch, pay
  // Owner decision #7: server-issued, single-use bill token (fetch rows only).
  // pay-bill takes this token and derives assessee + amount from it.
  billToken:      varchar("bill_token", { length: 64 }),
  billExpiresAt:  timestamp("bill_expires_at", { withTimezone: true }),
  billConsumedAt: timestamp("bill_consumed_at", { withTimezone: true }),
  // DEF-02: set ONLY by the signature-verified gateway callback.
  gatewayRef:     varchar("gateway_ref", { length: 64 }),
  confirmedAt:    timestamp("confirmed_at", { withTimezone: true }),
  createdAt:      timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:      timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  version:        integer("version").notNull().default(1),
}, (t) => ({
  // SEC-001 replay protection: a (payload, signature)-less pay-bill request
  // that has already been accepted once for this tenant+bbpsTxnId must not be
  // able to write a second receipt/DCB entry/GL event just by being replayed
  // with a fresh messageId (the outbox's markProcessed idempotency key is the
  // messageId, which is minted fresh on every publish — see commands.ts — so
  // it does not by itself catch a replayed business payload). See
  // migrations/0006_bbps_replay_protection.sql for the DB-level constraint
  // and consumer.ts for the ON CONFLICT DO NOTHING pre-insert check that
  // relies on it.
  bbpsTxnTenantUnique: uniqueIndex("bbps_transactions_tenant_txn_key").on(t.tenantId, t.bbpsTxnId),
}));

export type BillerConfigRow = typeof billerConfig.$inferSelect;
export type BbpsTransactionRow = typeof bbpsTransactions.$inferSelect;

export const schema = { billerConfig, bbpsTransactions };
