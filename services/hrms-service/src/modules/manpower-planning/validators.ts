import { z } from "zod";

/**
 * GAP-HR-STAFFING-PLAN-06 (HRM manual UAT): the plan-year bound was
 * `z.number().int().min(1900).max(3000)`, so a manpower / staffing plan could
 * be created for 1900 or 2031 — both surfaced on /hr/staffing-plan during the
 * HRM user-manual UAT. A sanctioned-post plan is a near-term funding
 * instrument: it is drawn for the current year, occasionally a correction to a
 * recent year, and at most a short forward window for advance planning. Bound
 * it to [MIN_PLAN_YEAR, currentYear + MAX_PLAN_YEAR_AHEAD] so absurd past /
 * far-future years are rejected at write time. The backend is the authority
 * here; the web year selector only ever lists years that already exist.
 */
export const MIN_PLAN_YEAR = 2000;
export const MAX_PLAN_YEAR_AHEAD = 2;
/** Inclusive upper bound for a plan year, evaluated against the current UTC year. */
export function maxPlanYear(now: Date = new Date()): number {
  return now.getUTCFullYear() + MAX_PLAN_YEAR_AHEAD;
}
/** A sane manpower / staffing plan year (see MIN_PLAN_YEAR / MAX_PLAN_YEAR_AHEAD). */
export const planYearField = z
  .number()
  .int()
  .min(MIN_PLAN_YEAR, `plan year must be ${MIN_PLAN_YEAR} or later`)
  .refine((y) => y <= maxPlanYear(), {
    message: `plan year cannot be more than ${MAX_PLAN_YEAR_AHEAD} year(s) in the future`,
  });

export const createPlanBody = z.object({
  planYear:           planYearField,
  unitId:             z.string().uuid(),
  cadre:              z.string().min(1).max(120),
  designationId:      z.string().uuid().optional(),
  requiredStrength:   z.number().int().nonnegative().default(0),
  sanctionedStrength: z.number().int().nonnegative().default(0),
  filledStrength:     z.number().int().nonnegative().default(0),
  remarks:            z.string().max(2000).optional(),
});
export type CreatePlanBody = z.infer<typeof createPlanBody>;

export const updatePlanBody = z.object({
  requiredStrength:   z.number().int().nonnegative().optional(),
  sanctionedStrength: z.number().int().nonnegative().optional(),
  filledStrength:     z.number().int().nonnegative().optional(),
  remarks:            z.string().max(2000).optional(),
});
export type UpdatePlanBody = z.infer<typeof updatePlanBody>;

const rosterCategory = z.enum(["SC", "ST", "OBC", "EWS", "UR", "PwD"]);

/** Manual category-wise roster inputs (override the auto-allocation). */
export const setRosterBody = z.object({
  entries: z.array(z.object({
    category:      rosterCategory,
    reservedCount: z.number().int().nonnegative(),
  })).min(1).max(6),
});
export type SetRosterBody = z.infer<typeof setRosterBody>;

export const approvePlanBody = z.object({
  refNoPrefix: z.string().min(1).max(40).optional(),
  title:       z.string().min(1).max(256).optional(),
  remarks:     z.string().max(2000).optional(),
});
export type ApprovePlanBody = z.infer<typeof approvePlanBody>;

export const advertiseRequisitionBody = z.object({
  advertisementRef: z.string().min(1).max(200),
});
export type AdvertiseRequisitionBody = z.infer<typeof advertiseRequisitionBody>;

export const idParam = z.object({ id: z.string().uuid() });
