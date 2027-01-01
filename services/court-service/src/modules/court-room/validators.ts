import { z } from "zod";
import { ROOM_TYPES, ROOM_STATUSES, SETTABLE_STATUSES, BLACKOUT_KINDS, isValidIsoDate, hhmmToMinutes, normalizeRoomCode, validateFacilities } from "./domain.js";

const uuid = z.string().uuid();
const isoDate = z.string().trim().refine(isValidIsoDate, "must be a real YYYY-MM-DD date");
const hhmm = z.string().trim().refine((v) => hhmmToMinutes(v) !== null, "must be HH:MM (24h)");
const isoInstant = z.string().trim().refine((v) => /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v)), "must be an ISO-8601 datetime");
const boolQuery = z.enum(["true", "false"]).transform((v) => v === "true").optional();

export const idParam = z.object({ id: uuid });
export const blackoutParam = z.object({ id: uuid, blackoutId: uuid });

const roomCode = z.string().trim().min(1).max(32).transform((v, ctx) => {
  try { return normalizeRoomCode(v); } catch (e) { ctx.addIssue({ code: "custom", message: (e as Error).message }); return z.NEVER; }
});
const facilities = z.record(z.string(), z.unknown()).transform((v, ctx) => {
  try { return validateFacilities(v); } catch (e) { ctx.addIssue({ code: "custom", message: (e as Error).message }); return z.NEVER; }
});
const text200 = z.string().trim().min(1).max(200);

export const createRoomBody = z.object({
  courtId: uuid,
  roomCode,
  name: text200,
  roomType: z.enum(ROOM_TYPES).default("physical"),
  capacity: z.number().int().min(1).max(100_000),
  building: text200.optional(),
  floor: z.string().trim().min(1).max(32).optional(),
  location: z.string().trim().min(1).max(1000).optional(),
  vcEnabled: z.boolean().optional(),
  facilities: facilities.default({}),
  openingTime: hhmm.optional(),
  closingTime: hhmm.optional(),
}).refine((b) => (b.openingTime === undefined) === (b.closingTime === undefined),
  { message: "openingTime and closingTime must be set together", path: ["openingTime"] })
  .refine((b) => b.openingTime === undefined || b.closingTime === undefined || hhmmToMinutes(b.closingTime)! > hhmmToMinutes(b.openingTime)!,
    { message: "closingTime must be after openingTime", path: ["closingTime"] })
  // virtual/hybrid rooms are VC-enabled by definition; default accordingly, reject an explicit contradiction
  .refine((b) => b.roomType === "physical" || b.vcEnabled !== false, { message: "a virtual/hybrid room must be VC-enabled", path: ["vcEnabled"] })
  .transform((b) => ({ ...b, vcEnabled: b.vcEnabled ?? b.roomType !== "physical" }));
export type CreateRoomBody = z.infer<typeof createRoomBody>;

/** Nullable building/floor/location/hours clear the value (PATCH semantics: absent = unchanged). */
export const updateRoomBody = z.object({
  name: text200.optional(),
  roomType: z.enum(ROOM_TYPES).optional(),
  capacity: z.number().int().min(1).max(100_000).optional(),
  building: text200.nullable().optional(),
  floor: z.string().trim().min(1).max(32).nullable().optional(),
  location: z.string().trim().min(1).max(1000).nullable().optional(),
  vcEnabled: z.boolean().optional(),
  facilities: facilities.optional(),
  status: z.enum(SETTABLE_STATUSES).optional(),
  openingTime: hhmm.nullable().optional(),
  closingTime: hhmm.nullable().optional(),
  expectedVersion: z.coerce.number().int().min(1),
});
export type UpdateRoomBody = z.infer<typeof updateRoomBody>;

export const versionBody = z.object({ expectedVersion: z.coerce.number().int().min(1) });
export type VersionBody = z.infer<typeof versionBody>;

export const listRoomsQuery = z.object({
  courtId: uuid.optional(),
  status: z.enum(ROOM_STATUSES).optional(),
  roomType: z.enum(ROOM_TYPES).optional(),
  vcEnabled: boolQuery,
});

/** A blackout is either a whole-day range (startDate..endDate inclusive, IST) or an instant range. */
export const createBlackoutBody = z.object({
  kind: z.enum(BLACKOUT_KINDS).default("maintenance"),
  reason: z.string().trim().min(1).max(500),
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  startAt: isoInstant.optional(),
  endAt: isoInstant.optional(),
}).superRefine((b, ctx) => {
  const dateMode = b.startDate !== undefined || b.endDate !== undefined;
  const instMode = b.startAt !== undefined || b.endAt !== undefined;
  if (dateMode === instMode) {
    ctx.addIssue({ code: "custom", message: "provide either startDate+endDate or startAt+endAt", path: ["startDate"] });
    return;
  }
  if (dateMode) {
    if (b.startDate === undefined || b.endDate === undefined) ctx.addIssue({ code: "custom", message: "startDate and endDate are both required", path: ["endDate"] });
    else if (b.endDate < b.startDate) ctx.addIssue({ code: "custom", message: "endDate must not precede startDate", path: ["endDate"] });
  } else if (b.startAt === undefined || b.endAt === undefined) {
    ctx.addIssue({ code: "custom", message: "startAt and endAt are both required", path: ["endAt"] });
  } else if (Date.parse(b.endAt) <= Date.parse(b.startAt)) {
    ctx.addIssue({ code: "custom", message: "endAt must be after startAt", path: ["endAt"] });
  }
});
export type CreateBlackoutBody = z.infer<typeof createBlackoutBody>;

export const listBlackoutsQuery = z.object({ includeInactive: boolQuery });

/** `to` may be the end-of-day bound 24:00. */
const slotTo = z.string().trim().refine((v) => v === "24:00" || hhmmToMinutes(v) !== null, "must be HH:MM (24h)");
export const availabilityQuery = z.object({ date: isoDate, from: hhmm.optional(), to: slotTo.optional() })
  .refine((q) => (q.from === undefined) === (q.to === undefined), { message: "from and to must be given together", path: ["to"] });
