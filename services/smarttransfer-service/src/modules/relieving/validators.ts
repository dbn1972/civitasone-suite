import { z } from "zod";

export const recordRelievingBody = z.object({
  orderId: z.string().uuid(),
  relievedOn: z.string().datetime(),
  sourceOfficeId: z.string().uuid(),
  relievingOrderRef: z.string().min(1).max(120).optional(),
  handover: z.object({
    handedOverTo: z.string().min(1).max(200),
    chargeReportRef: z.string().min(1).max(120),
  }),
  lpcRequested: z.boolean().default(true),
});
export type RecordRelievingBody = z.infer<typeof recordRelievingBody>;
export const recordRelievingPayload = z.object({
  orderId: z.string().uuid(),
  relievedOn: z.string().datetime(),
  sourceOfficeId: z.string().uuid(),
  relievingOrderRef: z.string().min(1).max(120).optional(),
  handover: recordRelievingBody.shape.handover,
  lpcRequested: z.boolean(),
});
export const byOrderQuery = z.object({
  orderId: z.string().uuid().optional(),
  status: z.string().max(32).optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});
