import { z } from "zod";

export const overrideBody = z.object({ postId: z.string().uuid(), reasonCode: z.string().min(1).max(64) });
export type OverrideBody = z.infer<typeof overrideBody>;
export const assignmentIdPayload = z.object({ id: z.string().uuid() });
export const overridePayload = overrideBody.extend({ id: z.string().uuid() });

export const assignmentListQuery = z.object({
  runId: z.string().uuid().optional(),
  status: z.string().max(32).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});
