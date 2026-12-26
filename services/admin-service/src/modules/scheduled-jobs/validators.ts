/** zod validators for scheduled-jobs commands. */
import { z } from "zod";
import { isValidCron } from "../backup/validators.js";

/**
 * 5-field cron (min hour dom month dow). Uses the shared grammar/range/calendar
 * check so impossible values (31-Feb, step 0, out-of-range fields) are rejected.
 */
export const cronExpressionSchema = z
  .string()
  .min(5)
  .max(100)
  .refine(isValidCron, { message: "Invalid cron expression (5 fields: minute hour day-of-month month day-of-week, in range, on a real calendar date)" });

export const createJobBody = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).default(""),
  cronExpression: cronExpressionSchema,
  timezone: z.string().min(1).max(50).default("Asia/Kolkata"),
  targetService: z.string().min(1).max(100),
  targetCommand: z.string().min(1).max(200),
  payload: z.record(z.unknown()).default({}),
  enabled: z.boolean().default(true),
});
export type CreateJobBody = z.infer<typeof createJobBody>;

export const updateJobBody = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  cronExpression: cronExpressionSchema.optional(),
  timezone: z.string().min(1).max(50).optional(),
  targetService: z.string().min(1).max(100).optional(),
  targetCommand: z.string().min(1).max(200).optional(),
  payload: z.record(z.unknown()).optional(),
  enabled: z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, { message: "at least one field required" });
export type UpdateJobBody = z.infer<typeof updateJobBody>;

export const jobIdParam = z.object({ id: z.string().uuid() });

/**
 * GAP-ADMIN-SCHEDULED-JOBS-01: why an operator deleted / ran / paused a job. It is
 * carried on the command and written to the audit event. Delete always needs one;
 * run-now needs one for jobs aimed at finance/hrms/audit (see targets.ts).
 */
export const reasonField = z.string().trim().min(3).max(500);
export const actionBody = z.object({ reason: reasonField.optional() }).strict();
export type ActionBody = z.infer<typeof actionBody>;
