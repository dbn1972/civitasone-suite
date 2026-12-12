import { pgSchema, uuid, varchar, text, integer, timestamp } from "drizzle-orm/pg-core";
import { encryptedText, encryptedJsonb } from "../../shared/pii-crypto.js";

/**
 * V4-G-07: the original send content a retry needs to reproduce the first
 * attempt (merge fields, marketing/consent classification, inline body).
 */
export type RetryPayload = {
  variables?: Record<string, string>;
  eventType?: string;
  category?: "transactional" | "marketing";
  campaignId?: string;
  subject?: string;
  body?: string;
};

export const deliveriesSchema = pgSchema("deliveries");

export const notificationDeliveries = deliveriesSchema.table("deliveries", {
  id:         uuid("id").primaryKey().defaultRandom(),
  tenantId:   uuid("tenant_id").notNull(),
  templateId: uuid("template_id").notNull(),
  // VIS-06 (DPDP): a phone/email — sealed at rest (AES-256-GCM envelope, migration 0054). Reads decrypt
  // transparently; legacy cleartext rows pass through until the backfill seals them. Never equality-match
  // on this column (random IV) — use `recipientHash`.
  recipient:  encryptedText("recipient").notNull(),
  /** VIS-06: keyed blind index of the canonical recipient (see recipient-hash.ts) — erasure lookup key. */
  recipientHash: varchar("recipient_hash", { length: 64 }),
  recipientId: uuid("recipient_id"),
  channel:    varchar("channel", { length: 32 }).notNull(),
  status:       varchar("status", { length: 24 }).notNull().default("queued"),
  sentAt:       timestamp("sent_at", { withTimezone: true }),
  error:        text("error"),
  retryCount:   integer("retry_count").notNull().default(0),
  nextRetryAt:  timestamp("next_retry_at", { withTimezone: true }),
  errorDetail:  text("error_detail"),
  /** V4-G-07: original send content, set when a retry is scheduled. */
  /** DEF-41: sealed at rest (enc:v2 envelope inside the jsonb) — carries subject/body/merge variables. */
  retryPayload: encryptedJsonb<RetryPayload>("retry_payload"),
  /** DEF-77 (G-08): the provider-assigned message id, when a receipt supplies one. */
  providerMessageId: varchar("provider_message_id", { length: 128 }),
  /** DEF-41: set when the retention sweep has scrubbed recipient + retry content from this row. */
  purgedAt:     timestamp("purged_at", { withTimezone: true }),
  createdAt:  timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:  uuid("created_by").notNull(),
  updatedBy:  uuid("updated_by").notNull(),
  version:    integer("version").notNull().default(1),
});

export type DeliveryRow    = typeof notificationDeliveries.$inferSelect;
export type DeliveryInsert = typeof notificationDeliveries.$inferInsert;

/**
 * DEF-77 (G-08): provider delivery receipts (Twilio / Meta / SES status callbacks). Append-only; the
 * normalised outcome is also folded into `deliveries.status` (see modules/receipts).
 */
export const deliveryReceipts = deliveriesSchema.table("delivery_receipts", {
  id:                uuid("id").primaryKey().defaultRandom(),
  tenantId:          uuid("tenant_id").notNull(),
  deliveryId:        uuid("delivery_id").notNull(),
  provider:          varchar("provider", { length: 32 }).notNull(),
  providerMessageId: varchar("provider_message_id", { length: 128 }),
  /** Normalised: sent | delivered | read | failed. */
  status:            varchar("status", { length: 16 }).notNull(),
  /** The provider's own status word, verbatim. */
  providerStatus:    varchar("provider_status", { length: 64 }).notNull(),
  errorCode:         varchar("error_code", { length: 64 }),
  occurredAt:        timestamp("occurred_at", { withTimezone: true }).notNull(),
  createdAt:         timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const deliveriesModuleSchema = { notificationDeliveries, deliveryReceipts };
