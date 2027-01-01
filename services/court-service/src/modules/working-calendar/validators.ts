import { z } from "zod";
import { HOLIDAY_SCOPES, isValidIsoDate } from "./domain.js";

const isoDate = z.string().trim().refine(isValidIsoDate, "must be a real YYYY-MM-DD date");
const name = z.string().trim().min(1).max(200);
const uuid = z.string().uuid();

export const idParam = z.object({ id: uuid });

/** `?courtId=` absent = all scopes; `?courtId=default` = tenant-default rows only. */
const courtFilter = z.union([z.literal("default"), uuid]).optional();
const boolQuery = z.enum(["true", "false"]).transform((v) => v === "true").optional();

export const listHolidaysQuery = z.object({
  courtId: courtFilter,
  year: z.coerce.number().int().min(1900).max(9999).optional(),
  includeInactive: boolQuery,
});
export const listVacationsQuery = z.object({ courtId: courtFilter, includeInactive: boolQuery });

/** Holiday master (§17.4). scope 'court' must name a court; national/state may be tenant-default or per-court. */
export const createHolidayBody = z.object({
  courtId: uuid.optional(),
  holidayDate: isoDate,
  name,
  scope: z.enum(HOLIDAY_SCOPES).default("national"),
  recurringAnnual: z.boolean().default(false),
}).refine((b) => b.scope !== "court" || !!b.courtId, { message: "courtId is required for a court-scoped holiday", path: ["courtId"] });
export type CreateHolidayBody = z.infer<typeof createHolidayBody>;

export const updateHolidayBody = z.object({
  holidayDate: isoDate.optional(),
  name: name.optional(),
  scope: z.enum(HOLIDAY_SCOPES).optional(),
  recurringAnnual: z.boolean().optional(),
  expectedVersion: z.coerce.number().int().min(1),
});
export type UpdateHolidayBody = z.infer<typeof updateHolidayBody>;

/** Court vacation period (inclusive range). */
export const createVacationBody = z.object({
  courtId: uuid.optional(),
  name,
  startDate: isoDate,
  endDate: isoDate,
}).refine((b) => b.endDate >= b.startDate, { message: "endDate must not precede startDate", path: ["endDate"] });
export type CreateVacationBody = z.infer<typeof createVacationBody>;

export const updateVacationBody = z.object({
  name: name.optional(),
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  expectedVersion: z.coerce.number().int().min(1),
});
export type UpdateVacationBody = z.infer<typeof updateVacationBody>;

export const versionBody = z.object({ expectedVersion: z.coerce.number().int().min(1) });
export type VersionBody = z.infer<typeof versionBody>;

/** Weekly-off pattern: weekdays 0 (Sun) .. 6 (Sat); at least one weekday must stay a working day. */
export const upsertConfigBody = z.object({
  courtId: uuid.optional(),
  weeklyOffDays: z.array(z.number().int().min(0).max(6)).max(6),
  rolloverEnabled: z.boolean().default(true),
  expectedVersion: z.coerce.number().int().min(1).optional(),
});
export type UpsertConfigBody = z.infer<typeof upsertConfigBody>;

export const configQuery = z.object({ courtId: courtFilter });

export const resolveQuery = z.object({
  courtId: uuid.optional(),
  date: isoDate,
  /** optional: working days to add from `date` (can be negative) */
  addWorkingDays: z.coerce.number().int().min(-3660).max(3660).optional(),
});
