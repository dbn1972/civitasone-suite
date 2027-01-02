import { z } from "zod";
import { MOVEMENT_KINDS } from "./domain.js";

const isoInstant = z.string().datetime();

export const createRequestBody = z.object({
  cycleId: z.string().uuid(),
  employeeId: z.string().uuid(),
  movementKind: z.enum(MOVEMENT_KINDS),
  initiation: z.enum(["self", "admin", "policy"]).default("self"),
  reasonCode: z.string().min(1).max(64),
  profile: z.object({
    cadre: z.string().min(1).max(120),
    district: z.string().min(1).max(120),
    currentPostSince: isoInstant,
    disciplinaryHold: z.boolean(),
    sourceOfficeId: z.string().uuid().optional(),
    designation: z.string().max(120).optional(),
  }),
  target: z.object({
    cadre: z.string().min(1).max(120).optional(),
    district: z.string().min(1).max(120).optional(),
    org: z.string().min(1).max(200).optional(),
    postId: z.string().uuid().optional(),
  }),
  terms: z
    .object({
      periodMonths: z.number().int().positive().max(600).optional(),
      lienRetained: z.boolean().optional(),
      foreignServiceTermsRef: z.string().min(1).max(200).optional(),
      cadreChangeConsent: z.boolean().optional(),
    })
    .optional(),
});
export type CreateRequestBody = z.infer<typeof createRequestBody>;

/** Command payload schema (route body + server-generated id). Shared with the consumer's trust boundary. */
export const createRequestPayload = z.object({
  id: z.string().uuid(),
  cycleId: z.string().uuid(),
  employeeId: z.string().uuid(),
  movementKind: z.enum(MOVEMENT_KINDS),
  initiation: z.enum(["self", "admin", "policy"]),
  reasonCode: z.string().min(1).max(64),
  profile: createRequestBody.shape.profile,
  target: createRequestBody.shape.target,
  terms: createRequestBody.shape.terms,
});

export const requestIdPayload = z.object({ id: z.string().uuid() });

export const requestListQuery = z.object({
  status: z.string().max(32).optional(),
  cycleId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});
