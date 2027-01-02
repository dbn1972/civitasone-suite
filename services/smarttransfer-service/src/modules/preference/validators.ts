import { z } from "zod";
import { MAX_PREFERENCES, validRanking } from "./domain.js";

const items = z
  .array(z.object({ postId: z.string().uuid(), rank: z.number().int().min(1).max(MAX_PREFERENCES) }))
  .min(1)
  .max(MAX_PREFERENCES)
  .refine(validRanking, { message: "ranks must be 1..n with no gaps and posts must be distinct" });

export const submitPreferenceBody = z.object({
  requestId: z.string().uuid(),
  items,
});
export type SubmitPreferenceBody = z.infer<typeof submitPreferenceBody>;
export const submitPreferencePayload = submitPreferenceBody.extend({ id: z.string().uuid() });

export const counselBody = z.object({
  sessionOn: z.string().datetime(),
  outcome: z.enum(["confirmed", "revised"]),
  notes: z.string().max(2000).optional(),
  revisedItems: items.optional(),
});
export type CounselBody = z.infer<typeof counselBody>;
export const counselPayload = counselBody.extend({ id: z.string().uuid() });

export const drawBody = z.object({
  cycleId: z.string().uuid(),
  postId: z.string().uuid(),
  vacancies: z.number().int().positive().max(1000),
  seed: z.number().int().min(-2147483648).max(2147483647).optional(),
});
export type DrawBody = z.infer<typeof drawBody>;
export const drawPayload = drawBody.extend({ id: z.string().uuid() });

export const prefListQuery = z.object({
  cycleId: z.string().uuid().optional(),
  status: z.string().max(32).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});
