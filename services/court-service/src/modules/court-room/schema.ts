/**
 * court-room — Drizzle table definitions (mirror migrations/0034_court_room.sql column-for-column).
 * Two tables in the `court` PG schema.
 */
import { pgSchema, uuid, integer, varchar, text, timestamp, boolean, jsonb, time } from "drizzle-orm/pg-core";

export const courtSchema = pgSchema("court");

const audit = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  version:   integer("version").notNull().default(1),
};

export const courtRoom = courtSchema.table("court_room", {
  id:          uuid("id").primaryKey().defaultRandom(),
  tenantId:    uuid("tenant_id").notNull(),
  courtId:     uuid("court_id").notNull(),
  roomCode:    varchar("room_code", { length: 32 }).notNull(),
  name:        varchar("name", { length: 200 }).notNull(),
  roomType:    varchar("room_type", { length: 16 }).notNull().default("physical"),
  capacity:    integer("capacity").notNull(),
  building:    varchar("building", { length: 200 }),
  floor:       varchar("floor", { length: 32 }),
  location:    text("location"),
  vcEnabled:   boolean("vc_enabled").notNull().default(false),
  facilities:  jsonb("facilities").$type<Record<string, string | number | boolean>>().notNull().default({}),
  status:      varchar("status", { length: 20 }).notNull().default("active"),
  openingTime: time("opening_time"),
  closingTime: time("closing_time"),
  ...audit,
});

export const courtRoomBlackout = courtSchema.table("court_room_blackout", {
  id:       uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  roomId:   uuid("room_id").notNull(),
  kind:     varchar("kind", { length: 16 }).notNull().default("maintenance"),
  reason:   varchar("reason", { length: 500 }).notNull(),
  startAt:  timestamp("start_at", { withTimezone: true }).notNull(),
  endAt:    timestamp("end_at", { withTimezone: true }).notNull(),
  active:   boolean("active").notNull().default(true),
  ...audit,
});

export type RoomRow = typeof courtRoom.$inferSelect;
export type BlackoutRow = typeof courtRoomBlackout.$inferSelect;

export const courtRoomSchema = { courtRoom, courtRoomBlackout };
