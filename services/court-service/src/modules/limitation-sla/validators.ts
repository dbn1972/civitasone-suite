import { z } from "zod";
import { LIMITATION_TRIGGER_KINDS, isValidIsoDate } from "./domain.js";

const isoDate = z.string().trim().refine(isValidIsoDate, "must be a real YYYY-MM-DD date");

export const caseIdParam = z.object({ id: z.string().uuid() });
export const clockIdParam = z.object({ id: z.string().uuid() });
export const condonationIdParam = z.object({ id: z.string().uuid() });
export const reservedIdParam = z.object({ id: z.string().uuid() });

/** Optional `?asOf=YYYY-MM-DD` on read endpoints (defaults to today's IST date, injected by the route). */
export const asOfQuery = z.object({ asOf: isoDate.optional() });

/**
 * Compute/refresh a limitation clock for a case (§9.4). `triggerDate` is optional for the
 * appeal/revision/review kinds — it defaults to the date of the case's latest issued order.
 * `filing_cause_of_action` REQUIRES an explicit triggerDate (the cause-of-action date).
 */
export const computeLimitationBody = z.object({
  triggerKind: z.enum(LIMITATION_TRIGGER_KINDS),
  triggerDate: isoDate.optional(),
}).refine((b) => b.triggerKind !== "filing_cause_of_action" || !!b.triggerDate, {
  message: "triggerDate is required for filing_cause_of_action",
  path: ["triggerDate"],
});
export type ComputeLimitationBody = z.infer<typeof computeLimitationBody>;

/** File an application to condone delay (§25.1). */
export const fileCondonationBody = z.object({
  reason:     z.string().trim().min(1).max(4000),
  daysSought: z.coerce.number().int().min(1).max(36500),
});
export type FileCondonationBody = z.infer<typeof fileCondonationBody>;

/** Decide a condonation (maker-checker). `grantedDays` defaults to daysSought; `waive` lifts the bar entirely. */
export const decideCondonationBody = z.object({
  decision:        z.enum(["approved", "rejected"]),
  grantedDays:     z.coerce.number().int().min(1).max(36500).optional(),
  waive:           z.boolean().optional(),
  remarks:         z.string().trim().max(2000).optional(),
  expectedVersion: z.coerce.number().int().min(1),
});
export type DecideCondonationBody = z.infer<typeof decideCondonationBody>;

/** Manually pause/resume a case's disposal SLA (e.g. a stay order). */
export const slaTransitionBody = z.object({
  action: z.enum(["pause", "resume"]),
  reason: z.string().trim().max(1000).optional(),
});
export type SlaTransitionBody = z.infer<typeof slaTransitionBody>;

/** Extend a reserved order's expected pronouncement date. */
export const extendReservedBody = z.object({
  newExpectedDate: isoDate,
  extensionRef:    z.string().trim().min(1).max(500),
  expectedVersion: z.coerce.number().int().min(1),
});
export type ExtendReservedBody = z.infer<typeof extendReservedBody>;

/** Sweep running clocks/SLAs/reservations as of a date (defaults to IST today). */
export const sweepBody = z.object({
  asOf:              isoDate.optional(),
  expiryWarningDays: z.coerce.number().int().min(0).max(365).optional(),
});
export type SweepBody = z.infer<typeof sweepBody>;
