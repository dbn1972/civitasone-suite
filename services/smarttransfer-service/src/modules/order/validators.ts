import { z } from "zod";

export const generateOrderBody = z.object({
  assignmentId: z.string().uuid(),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD"),
});
export type GenerateOrderBody = z.infer<typeof generateOrderBody>;
export const generateOrderPayload = generateOrderBody.extend({ id: z.string().uuid() });

export const orderIdPayload = z.object({ id: z.string().uuid() });
export const reasonBody = z.object({ reasonCode: z.string().min(1).max(64) });
export const reasonPayload = reasonBody.extend({ id: z.string().uuid() });

export const orderListQuery = z.object({
  status: z.string().max(32).optional(),
  employeeId: z.string().uuid().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});
