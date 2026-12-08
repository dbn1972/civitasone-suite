import { pgSchema, uuid, text, integer, bigint, char, varchar, timestamp, date } from "drizzle-orm/pg-core";

export const poSchema = pgSchema("po");

export const procurementPos = poSchema.table("procurement_pos", {
  id:              uuid("id").primaryKey().defaultRandom(),
  tenantId:        uuid("tenant_id").notNull(),
  poNo:            text("po_no").notNull(),
  vendorId:        uuid("vendor_id").notNull(),
  indentRef:       text("indent_ref").notNull(),
  sanctionRef:     text("sanction_ref"),
  rateContractRef: text("rate_contract_ref"),
  gemOrderNo:      text("gem_order_no"),
  // D4c #28: basis for a PO to a vendor with no empanelment record - the awarded
  // tender it is linked to and/or the GeM order reference.
  tenderId:        uuid("tender_id"),
  gemOrderRef:     text("gem_order_ref"),
  // SVC-046: distinguishes a supply Purchase Order from a service / work order.
  orderType:       varchar("order_type", { length: 16 }).notNull().default("supply"),
  totalMinor:      bigint("total_minor", { mode: "bigint" }).notNull().default(0n),
  currency:        char("currency", { length: 3 }).notNull().default("INR"),
  status:          varchar("status", { length: 24 }).notNull().default("draft"),
  deliveryDate:    date("delivery_date"),
  // D4 (UAT g4-procurement): populated when the PO is closed (PATCH /pos/:id/close). Migration 0046.
  closedAt:        timestamp("closed_at", { withTimezone: true }),
  closureReason:   text("closure_reason"),
  // UAT bundle 22 (W2, migration 0050): the checker's reason, set only with status "rejected"; shown to the maker.
  rejectionReason: text("rejection_reason"),
  // DEF-32 (migration 0052): the legal-service contract review that clears a high-value PO.
  legalReviewId:   uuid("legal_review_id"),
  createdAt:       timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:       timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:       uuid("created_by").notNull(),
  updatedBy:       uuid("updated_by").notNull(),
  version:         integer("version").notNull().default(1),
});

/**
 * SVC-046: PO / Work-order amendment + change-order versioning. Each amendment
 * captures a monotonically-increasing amendment_no per PO with a value delta and
 * maker-checker approval (pending -> approved / rejected).
 */
export const procurementPoAmendments = poSchema.table("procurement_po_amendments", {
  id:             uuid("id").primaryKey().defaultRandom(),
  poId:           uuid("po_id").notNull(),
  tenantId:       uuid("tenant_id").notNull(),
  amendmentNo:    integer("amendment_no").notNull(),
  amendmentType:  varchar("amendment_type", { length: 24 }).notNull().default("scope"),
  status:         varchar("status", { length: 16 }).notNull().default("pending"),
  reason:         text("reason").notNull(),
  deltaMinor:     bigint("delta_minor", { mode: "bigint" }).notNull().default(0n),
  prevTotalMinor: bigint("prev_total_minor", { mode: "bigint" }).notNull().default(0n),
  newTotalMinor:  bigint("new_total_minor", { mode: "bigint" }).notNull().default(0n),
  currency:       char("currency", { length: 3 }).notNull().default("INR"),
  effectiveDate:  date("effective_date"),
  requestedBy:    uuid("requested_by").notNull(),
  approvedBy:     uuid("approved_by"),
  approvedAt:     timestamp("approved_at", { withTimezone: true }),
  rejectedReason: text("rejected_reason"),
  createdAt:      timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:      timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:      uuid("created_by").notNull(),
  updatedBy:      uuid("updated_by").notNull(),
  version:        integer("version").notNull().default(1),
});

/** SVC-046: delivery-schedule / milestone tracking for a PO / work order. */
export const procurementPoMilestones = poSchema.table("procurement_po_milestones", {
  id:            uuid("id").primaryKey().defaultRandom(),
  poId:          uuid("po_id").notNull(),
  tenantId:      uuid("tenant_id").notNull(),
  milestoneNo:   integer("milestone_no").notNull(),
  title:         text("title").notNull(),
  description:   text("description"),
  dueDate:       date("due_date"),
  amountMinor:   bigint("amount_minor", { mode: "bigint" }).notNull().default(0n),
  currency:      char("currency", { length: 3 }).notNull().default("INR"),
  deliveredQty:  integer("delivered_qty").notNull().default(0),
  status:        varchar("status", { length: 16 }).notNull().default("pending"),
  completedAt:   timestamp("completed_at", { withTimezone: true }),
  createdAt:     timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:     timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:     uuid("created_by").notNull(),
  updatedBy:     uuid("updated_by").notNull(),
  version:       integer("version").notNull().default(1),
});

export const procurementPoItems = poSchema.table("procurement_po_items", {
  id:             uuid("id").primaryKey().defaultRandom(),
  poId:           uuid("po_id").notNull(),
  tenantId:       uuid("tenant_id").notNull(),
  itemCode:       text("item_code").notNull(),
  description:    text("description").notNull(),
  quantity:       integer("quantity").notNull().default(1),
  unit:           varchar("unit", { length: 32 }).notNull().default("nos"),
  unitPriceMinor: bigint("unit_price_minor", { mode: "bigint" }).notNull().default(0n),
  currency:       char("currency", { length: 3 }).notNull().default("INR"),
  itemType:       varchar("item_type", { length: 16 }).notNull().default("consumable"),
  // UAT ux-docs (migration 0049): GST rate in basis points (1800 = 18%) and HSN/SAC; optional.
  gstRateBp:      integer("gst_rate_bp"),
  hsnSac:         varchar("hsn_sac", { length: 8 }),
  createdAt:      timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:      timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:      uuid("created_by").notNull(),
  updatedBy:      uuid("updated_by").notNull(),
  version:        integer("version").notNull().default(1),
});

/**
 * DEF-32 (migration 0052): durable record of legal.contract_review.cleared, written by modules/clearance/consumer.ts and
 * read by the high-value PO approval gate. (The 24h cache alone would let a clearance lapse before the PO is approved.)
 */
export const legalClearances = poSchema.table("legal_clearances", {
  tenantId:    uuid("tenant_id").notNull(),
  reviewId:    uuid("review_id").notNull(),
  contractRef: text("contract_ref").notNull(),
  valueMinor:  text("value_minor").notNull(),
  clearedAt:   timestamp("cleared_at", { withTimezone: true }).notNull().defaultNow(),
});

export type PoRow    = typeof procurementPos.$inferSelect;
export type PoInsert = typeof procurementPos.$inferInsert;
export type PoAmendmentRow    = typeof procurementPoAmendments.$inferSelect;
export type PoAmendmentInsert = typeof procurementPoAmendments.$inferInsert;
export type PoMilestoneRow    = typeof procurementPoMilestones.$inferSelect;
export type PoMilestoneInsert = typeof procurementPoMilestones.$inferInsert;

export const schema = { legalClearances, procurementPos, procurementPoItems, procurementPoAmendments, procurementPoMilestones };
