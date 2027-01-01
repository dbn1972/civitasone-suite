/**
 * evidence — Drizzle table definitions.
 *
 * This table lives in the `court` PostgreSQL schema and mirrors, column-for-column,
 * the DDL created by migrations/0006_court_evidence.sql.
 *
 * Scope: evidence & exhibits (§22).
 *
 * Tamper-evidence: content_hash holds the lowercase hex SHA-256 digest of the file
 * referenced by storage_ref (an opaque S3 object reference). The digest is computed
 * by the app layer and stored verbatim so re-computation can detect tampering.
 *
 * Standard mutable-entity columns: id (uuid PK), tenant_id, created_at, updated_at,
 * created_by, updated_by, version.
 */
import { pgSchema, uuid, text, integer, varchar, timestamp, boolean } from "drizzle-orm/pg-core";

/** The `court` PG schema — every court-service table is namespaced under it. */
export const courtSchema = pgSchema("court");

// ─── Evidence & exhibits ────────────────────────────────────────────────────────

export const evidence = courtSchema.table("evidence", {
  id:            uuid("id").primaryKey().defaultRandom(),
  tenantId:      uuid("tenant_id").notNull(),
  caseId:        uuid("case_id").notNull(),
  filingId:      uuid("filing_id"),
  exhibitNumber: varchar("exhibit_number", { length: 32 }),
  title:         text("title").notNull(),
  evidenceType:  varchar("evidence_type", { length: 32 }).notNull().default("document"),
  storageRef:    varchar("storage_ref", { length: 512 }),
  contentHash:   varchar("content_hash", { length: 64 }),
  status:        varchar("status", { length: 16 }).notNull().default("submitted"),
  submittedBy:   uuid("submitted_by"),
  rulingRemarks: text("ruling_remarks"),
  ruledBy:       uuid("ruled_by"),
  ruledAt:       timestamp("ruled_at", { withTimezone: true }),
  createdAt:     timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:     timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:     uuid("created_by"),
  updatedBy:     uuid("updated_by"),
  version:       integer("version").notNull().default(1),
  // ── 0031 evidence integrity (additive) ──
  classification:         varchar("classification", { length: 16 }).notNull().default("public"),
  preSealClassification:  varchar("pre_seal_classification", { length: 16 }),
  sealedBy:               uuid("sealed_by"),
  sealedAt:               timestamp("sealed_at", { withTimezone: true }),
  sealReason:             text("seal_reason"),
  currentVersionNo:       integer("current_version_no").notNull().default(1),
  redactedVersionNo:      integer("redacted_version_no"),
  currentHolder:          varchar("current_holder", { length: 255 }),
  originalLocation:       varchar("original_location", { length: 512 }),
  dscSignature:           text("dsc_signature"),
  dscSignerCn:            varchar("dsc_signer_cn", { length: 255 }),
  dscChainTrusted:        boolean("dsc_chain_trusted").notNull().default(false),
  dscVerifiedAt:          timestamp("dsc_verified_at", { withTimezone: true }),
  disposedAt:             timestamp("disposed_at", { withTimezone: true }),
  disposedBy:             uuid("disposed_by"),
  disposalReason:         text("disposal_reason"),
});

/** Append-only, hash-chained chain-of-custody log (0031). */
export const evidenceCustodyEvent = courtSchema.table("evidence_custody_event", {
  id:          uuid("id").primaryKey().defaultRandom(),
  tenantId:    uuid("tenant_id").notNull(),
  evidenceId:  uuid("evidence_id").notNull(),
  seq:         integer("seq").notNull(),
  action:      varchar("action", { length: 24 }).notNull(),
  actor:       uuid("actor").notNull(),
  fromHolder:  varchar("from_holder", { length: 255 }),
  toHolder:    varchar("to_holder", { length: 255 }),
  note:        text("note"),
  occurredAt:  timestamp("occurred_at", { withTimezone: true }).notNull(),
  prevHash:    varchar("prev_hash", { length: 64 }).notNull(),
  entryHash:   varchar("entry_hash", { length: 64 }).notNull(),
  createdAt:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  version:     integer("version").notNull().default(1),
});

export const evidenceVersion = courtSchema.table("evidence_version", {
  id:          uuid("id").primaryKey().defaultRandom(),
  tenantId:    uuid("tenant_id").notNull(),
  evidenceId:  uuid("evidence_id").notNull(),
  versionNo:   integer("version_no").notNull(),
  kind:        varchar("kind", { length: 16 }).notNull(),
  storageRef:  varchar("storage_ref", { length: 512 }),
  contentHash: varchar("content_hash", { length: 64 }),
  note:        text("note"),
  createdAt:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:   uuid("created_by"),
  version:     integer("version").notNull().default(1),
});

export const evidenceObjection = courtSchema.table("evidence_objection", {
  id:              uuid("id").primaryKey(),
  tenantId:        uuid("tenant_id").notNull(),
  evidenceId:      uuid("evidence_id").notNull(),
  raisedBy:        uuid("raised_by").notNull(),
  raisedByParty:   uuid("raised_by_party"),
  grounds:         text("grounds").notNull(),
  status:          varchar("status", { length: 16 }).notNull().default("raised"),
  decidedBy:       uuid("decided_by"),
  decidedAt:       timestamp("decided_at", { withTimezone: true }),
  decisionRemarks: text("decision_remarks"),
  createdAt:       timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:       timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:       uuid("created_by"),
  updatedBy:       uuid("updated_by"),
  version:         integer("version").notNull().default(1),
});

export const evidenceLegalHold = courtSchema.table("evidence_legal_hold", {
  id:            uuid("id").primaryKey(),
  tenantId:      uuid("tenant_id").notNull(),
  caseId:        uuid("case_id").notNull(),
  evidenceId:    uuid("evidence_id"),
  reason:        text("reason").notNull(),
  status:        varchar("status", { length: 16 }).notNull().default("active"),
  placedBy:      uuid("placed_by").notNull(),
  placedAt:      timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
  releasedBy:    uuid("released_by"),
  releasedAt:    timestamp("released_at", { withTimezone: true }),
  releaseReason: text("release_reason"),
  createdAt:     timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:     timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:     uuid("created_by"),
  updatedBy:     uuid("updated_by"),
  version:       integer("version").notNull().default(1),
});

// ─── Inferred row/insert types ─────────────────────────────────────────────────

export type EvidenceRow    = typeof evidence.$inferSelect;
export type EvidenceInsert = typeof evidence.$inferInsert;

/** Merged export consumed by shared/db.ts to assemble the full Drizzle schema. */
export const evidenceSchema = {
  evidence,
  evidenceCustodyEvent,
  evidenceVersion,
  evidenceObjection,
  evidenceLegalHold,
};
