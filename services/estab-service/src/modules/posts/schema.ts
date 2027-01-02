/**
 * post-register module — sanctioned-strength control (posts, not people).
 * PG schema `posts`. Money: bigint paise. RLS: FORCE on app.tenant_id (migration 0064).
 */
import { pgSchema, uuid, text, varchar, integer, bigint, date, timestamp, jsonb } from "drizzle-orm/pg-core";

export const postsSchema = pgSchema("posts");

export const cadres = postsSchema.table("cadres", {
  id:           uuid("id").primaryKey().defaultRandom(),
  tenantId:     uuid("tenant_id").notNull(),
  code:         varchar("code", { length: 32 }).notNull(),
  name:         text("name").notNull(),
  serviceGroup: varchar("service_group", { length: 24 }).notNull(),
  status:       varchar("status", { length: 16 }).notNull().default("active"),
  createdAt:    timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:    uuid("created_by").notNull(),
});

export const sanctionedPosts = postsSchema.table("sanctioned_posts", {
  id:                   uuid("id").primaryKey().defaultRandom(),
  tenantId:             uuid("tenant_id").notNull(),
  postNumber:           varchar("post_number", { length: 48 }).notNull(),
  cadreId:              uuid("cadre_id").notNull(),
  designation:          text("designation").notNull(),
  payLevel:             varchar("pay_level", { length: 16 }).notNull(),
  orgUnit:              text("org_unit").notNull(),
  office:               text("office").notNull(),
  sanctionedCount:      integer("sanctioned_count").notNull(),
  postType:             varchar("post_type", { length: 16 }).notNull().default("permanent"),
  status:               varchar("status", { length: 16 }).notNull().default("active"),
  sanctionOrderRef:     text("sanction_order_ref").notNull(),
  sanctionOrderDate:    date("sanction_order_date").notNull(),
  effectiveFrom:        date("effective_from").notNull(),
  effectiveTo:          date("effective_to"),
  supersedesPostId:     uuid("supersedes_post_id"),
  endReason:            varchar("end_reason", { length: 24 }),
  annualPayPaise:       bigint("annual_pay_paise", { mode: "bigint" }).notNull().default(0n),
  annualAllowancesPaise: bigint("annual_allowances_paise", { mode: "bigint" }).notNull().default(0n),
  costBasis:            text("cost_basis"),
  version:              integer("version").notNull().default(1),
  createdAt:            timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt:            timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:            uuid("created_by").notNull(),
  updatedBy:            uuid("updated_by").notNull(),
});

export const postProposals = postsSchema.table("post_proposals", {
  id:               uuid("id").primaryKey().defaultRandom(),
  tenantId:         uuid("tenant_id").notNull(),
  actionType:       varchar("action_type", { length: 16 }).notNull(),
  targetPostId:     uuid("target_post_id"),
  newPostId:        uuid("new_post_id"),
  payload:          jsonb("payload").notNull(),
  sanctionOrderRef: text("sanction_order_ref").notNull(),
  effectiveDate:    date("effective_date").notNull(),
  status:           varchar("status", { length: 16 }).notNull().default("pending"),
  proposedBy:       uuid("proposed_by").notNull(),
  proposedAt:       timestamp("proposed_at", { withTimezone: true }).notNull().defaultNow(),
  decidedBy:        uuid("decided_by"),
  decidedAt:        timestamp("decided_at", { withTimezone: true }),
  decisionRemarks:  text("decision_remarks"),
});

export const postFilledCounts = postsSchema.table("post_filled_counts", {
  id:          uuid("id").primaryKey().defaultRandom(),
  tenantId:    uuid("tenant_id").notNull(),
  postId:      uuid("post_id").notNull(),
  asOfDate:    date("as_of_date").notNull(),
  filledCount: integer("filled_count").notNull(),
  source:      varchar("source", { length: 16 }).notNull().default("manual"),
  reportedBy:  uuid("reported_by").notNull(),
  reportedAt:  timestamp("reported_at", { withTimezone: true }).notNull().defaultNow(),
});

export const rosters = postsSchema.table("rosters", {
  id:          uuid("id").primaryKey().defaultRandom(),
  tenantId:    uuid("tenant_id").notNull(),
  cadreId:     uuid("cadre_id").notNull(),
  name:        text("name").notNull(),
  model:       varchar("model", { length: 16 }).notNull(),
  totalPoints: integer("total_points").notNull(),
  status:      varchar("status", { length: 16 }).notNull().default("active"),
  createdAt:   timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy:   uuid("created_by").notNull(),
});

export const rosterPoints = postsSchema.table("roster_points", {
  id:              uuid("id").primaryKey().defaultRandom(),
  tenantId:        uuid("tenant_id").notNull(),
  rosterId:        uuid("roster_id").notNull(),
  pointNo:         integer("point_no").notNull(),
  category:        varchar("category", { length: 8 }).notNull(),
  status:          varchar("status", { length: 20 }).notNull().default("vacant"),
  postId:          uuid("post_id"),
  incumbentRef:    text("incumbent_ref"),
  filledOn:        date("filled_on"),
  carriedFromYear: integer("carried_from_year"),
  updatedAt:       timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy:       uuid("updated_by"),
});

export const schema = { cadres, sanctionedPosts, postProposals, postFilledCounts, rosters, rosterPoints };
