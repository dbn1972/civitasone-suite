import { pgSchema, uuid, varchar, integer, bigint, boolean, timestamp, jsonb, text } from "drizzle-orm/pg-core";

export const vendorSchema = pgSchema("vendor");

export const vendorRegistrations = vendorSchema.table("vendor_registrations", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  registrationNumber: varchar("registration_number", { length: 64 }).notNull().unique(),
  status: varchar("status", { length: 32 }).notNull().default("draft"),
  // DEF-PII: enc:v2 envelope (or legacy plaintext on un-backfilled rows); widened from varchar(256).
  vendorName: text("vendor_name").notNull(),
  // DEF-10: holds an enc:v2 envelope (or legacy 12-digit plaintext on old rows).
  vendorAadhaar: text("vendor_aadhaar").notNull(),
  // DEF-PII: enc:v2 envelope (or legacy plaintext); widened from varchar(15).
  vendorPhone: text("vendor_phone").notNull(),
  vendorPhoto: text("vendor_photo"),
  category: varchar("category", { length: 32 }).notNull(),
  preferredZone: text("preferred_zone"),
  allocatedZone: text("allocated_zone"),
  allocatedSpot: text("allocated_spot"),
  documents: jsonb("documents").$type<Array<{ docType: string; fileId: string; uploadedAt: string }>>().notNull().default([]),
  feeMinor: bigint("fee_minor", { mode: "bigint" }),
  feeCurrency: varchar("fee_currency", { length: 3 }).notNull().default("INR"),
  feePaid: boolean("fee_paid").notNull().default(false),
  feeTransactionId: varchar("fee_transaction_id", { length: 128 }),
  feeChallanRaisedAt: timestamp("fee_challan_raised_at", { withTimezone: true }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  // DEF-21: token user that owns this registration; vendor-role reads filter on it.
  ownerUserId: uuid("owner_user_id").notNull(),
  createdBy: uuid("created_by").notNull(),
  updatedBy: uuid("updated_by").notNull(),
  version: integer("version").notNull().default(1),
});

export type VendorRegistrationRow = typeof vendorRegistrations.$inferSelect;
export type VendorRegistrationInsert = typeof vendorRegistrations.$inferInsert;

export const vendorConsents = vendorSchema.table("vendor_consents", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  registrationId: uuid("registration_id").notNull(),
  subjectUserId: uuid("subject_user_id").notNull(),
  purpose: varchar("purpose", { length: 64 }).notNull(),
  noticeVersion: varchar("notice_version", { length: 32 }).notNull(),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull(),
});

export const schema = { vendorRegistrations, vendorConsents };
