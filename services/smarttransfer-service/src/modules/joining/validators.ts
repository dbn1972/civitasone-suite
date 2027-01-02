import { z } from "zod";

export const recordJoiningBody = z.object({
  orderId: z.string().uuid(),
  joinedOn: z.string().datetime(),
  destOfficeId: z.string().uuid(),
  reportedOn: z.string().datetime().optional(),
  chargeAssumedOn: z.string().datetime().optional(),
  joiningReportRef: z.string().min(1).max(120),
});
export type RecordJoiningBody = z.infer<typeof recordJoiningBody>;
export const recordJoiningPayload = recordJoiningBody;
export { byOrderQuery } from "../relieving/validators.js";
