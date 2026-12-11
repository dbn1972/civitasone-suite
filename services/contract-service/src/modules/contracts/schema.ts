import { pgSchema, uuid, text, integer, bigint, char, varchar, timestamp, date, jsonb } from "drizzle-orm/pg-core";

export const contractsSchema = pgSchema("contracts");

export const contractContracts = contractsSchema.table("contract_contracts", {
  id:          uuid("id").primaryKey().defaultRandom(),
  tenantId:    uuid("tenant_id").notNull(),
  contractNo:  text("contract_no").notNull(),
  vendorId:    uuid("vendor_id").notNull(),
  poRef:       text("po_ref"),
  title:       text("title").notNull(),
  valueMinor:  bigint("value_minor", { mode: "bigint" }).notNull().default(0n),
  currency:    char("currency", { length: 3 }).notNull().default("INR"),
  startDate:   date("start_date").notNull(),
  expiry:      date("expiry").notNull(),
  status:      varchar("status", { length: 24 }).notNull().default("draft"),
  slaTerms:    jsonb("sla_terms"),
  createdAt:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:   timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:   uuid("created_by").notNull(),
  updatedBy:   uuid("updated_by").notNull(),
  version:     integer("version").notNull().default(1),
});

export const contractMilestones = contractsSchema.table("contract_milestones", {
  id:           uuid("id").primaryKey().defaultRandom(),
  contractId:   uuid("contract_id").notNull(),
  tenantId:     uuid("tenant_id").notNull(),
  title:        text("title").notNull(),
  dueDate:      date("due_date").notNull(),
  amountMinor:  bigint("amount_minor", { mode: "bigint" }).notNull().default(0n),
  currency:     char("currency", { length: 3 }).notNull().default("INR"),
  status:       varchar("status", { length: 24 }).notNull().default("pending"),
  achievedDate: date("achieved_date"),
  penaltyMinor: bigint("penalty_minor", { mode: "bigint" }).notNull().default(0n),
  netPayableMinor: bigint("net_payable_minor", { mode: "bigint" }),
  createdAt:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:    uuid("created_by").notNull(),
  updatedBy:    uuid("updated_by").notNull(),
  version:      integer("version").notNull().default(1),
});

export const contractAmendments = contractsSchema.table("contract_amendments", {
  id:           uuid("id").primaryKey().defaultRandom(),
  contractId:   uuid("contract_id").notNull(),
  tenantId:     uuid("tenant_id").notNull(),
  amendmentNo:  integer("amendment_no").notNull().default(1),
  reason:       text("reason").notNull(),
  valueDelta:   bigint("value_delta", { mode: "bigint" }).notNull().default(0n),
  newExpiry:    date("new_expiry"),
  approvedBy:   uuid("approved_by"),
  /** DEF-36 (migration 0025): pending -> approved | rejected. Only `approved` rows have changed the contract. */
  status:       varchar("status", { length: 16 }).notNull().default("approved"),
  createdAt:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:    uuid("created_by").notNull(),
  updatedBy:    uuid("updated_by").notNull(),
  version:      integer("version").notNull().default(1),
});

export type ContractRow    = typeof contractContracts.$inferSelect;
export type ContractInsert = typeof contractContracts.$inferInsert;
export type AmendmentRow   = typeof contractAmendments.$inferSelect;

export const contractPerformanceBonds = contractsSchema.table("contract_performance_bonds", {
  id:           uuid("id").primaryKey().defaultRandom(),
  contractId:   uuid("contract_id").notNull(),
  tenantId:     uuid("tenant_id").notNull(),
  bondType:     varchar("bond_type", { length: 32 }).notNull().default("performance"),
  amountMinor:  bigint("amount_minor", { mode: "bigint" }).notNull().default(0n),
  currency:     char("currency", { length: 3 }).notNull().default("INR"),
  issuer:       text("issuer").notNull(),
  referenceNo:  text("reference_no").notNull(),
  validFrom:    date("valid_from").notNull(),
  validTo:      date("valid_to").notNull(),
  status:       varchar("status", { length: 24 }).notNull().default("held"),
  notes:        text("notes"),
  createdAt:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:    uuid("created_by").notNull(),
  updatedBy:    uuid("updated_by").notNull(),
  version:      integer("version").notNull().default(1),
});

/**
 * DEF-32 (migration 0026): durable record of legal.contract_review.cleared (legal-service). A contract at or above the
 * legal-clearance threshold can only be activated once a clearance exists whose contract_ref is its contract number.
 */
export const contractLegalClearances = contractsSchema.table("contract_legal_clearances", {
  tenantId:    uuid("tenant_id").notNull(),
  reviewId:    uuid("review_id").notNull(),
  contractRef: text("contract_ref").notNull(),
  valueMinor:  text("value_minor").notNull(),
  clearedAt:   timestamp("cleared_at", { withTimezone: true }).notNull().defaultNow(),
});

/** N-C6 (migration 0027): atomic claim on a (tenant, normalised contractNo) taken by the API before enqueuing a create. */
export const contractNumberReservations = contractsSchema.table("contract_number_reservations", {
  tenantId:   uuid("tenant_id").notNull(),
  numberKey:  text("number_key").notNull(),
  contractId: uuid("contract_id").notNull(),
  reservedAt: timestamp("reserved_at", { withTimezone: true }).notNull().defaultNow(),
});

export type PerformanceBondRow = typeof contractPerformanceBonds.$inferSelect;

export const schema = { contractNumberReservations, contractLegalClearances, contractContracts, contractMilestones, contractAmendments, contractPerformanceBonds };
