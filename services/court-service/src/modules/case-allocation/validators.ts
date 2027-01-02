import { z } from "zod";
import { ALLOCATION_METHODS, ALLOCATION_STATUSES, CONFLICT_SUBJECT_KINDS } from "./domain.js";

/** Lower-cased at the boundary so identity comparisons (conflict / recusal blocks, uniqueness) are case-insensitive. */
const uuid = z.string().uuid().transform((s) => s.toLowerCase());
const code = z.string().trim().min(1).max(64);
const text = (max: number) => z.string().trim().min(1).max(max);
const nullableUuid = uuid.nullish().transform((v) => v ?? null);
const paise = z.string().trim().regex(/^\d{1,30}$/, "must be a non-negative integer amount in paise");
const nullablePaise = paise.nullish().transform((v) => v ?? null);
const codeList = z.array(code).max(50).default([]);

export const idParam = z.object({ id: uuid });
export const caseIdParam = z.object({ caseId: uuid });
export const versionBody = z.object({ expectedVersion: z.coerce.number().int().min(1) });

/**
 * An officer eligible to be considered (§8.2 mapping, ids only). Supplied by the caller until the
 * court-officer module exposes this as a provider — the decision logic does not change then.
 */
export const candidateSchema = z.object({
  officerId: uuid,
  courtId: nullableUuid,
  benchId: nullableUuid,
  active: z.boolean().default(true),
  currentWorkload: z.number().int().min(0).max(1_000_000),
  workloadLimit: z.number().int().min(0).max(1_000_000).nullish().transform((v) => v ?? null),
  territorialCodes: codeList,
  subjectCodes: codeList,
  caseTypeCodes: codeList,
  specialisations: codeList,
  minValuePaise: nullablePaise,
  maxValuePaise: nullablePaise,
}).refine((c) => c.minValuePaise === null || c.maxValuePaise === null || BigInt(c.minValuePaise) <= BigInt(c.maxValuePaise),
  { message: "minValuePaise must not exceed maxValuePaise", path: ["minValuePaise"] });

const candidates = z.array(candidateSchema).min(1).max(200)
  .refine((cs) => new Set(cs.map((c) => c.officerId)).size === cs.length, "candidate officerIds must be unique");

/** Case attributes the allocation rules look at. All optional; the case type defaults from the case itself. */
const factFields = {
  caseTypeCode: code.nullish().transform((v) => v ?? null),
  territorialCode: code.nullish().transform((v) => v ?? null),
  subjectCode: code.nullish().transform((v) => v ?? null),
  specialisationCodes: codeList,
  valuePaise: paise.nullish().transform((v) => v ?? null),
  partyIds: z.array(uuid).max(200).default([]),
  advocateIds: z.array(uuid).max(200).default([]),
};

const method = z.enum(ALLOCATION_METHODS);

const requireManualPick = (b: { method: string; manualOfficerId?: string | undefined }, ctx: z.RefinementCtx): void => {
  if (b.method === "manual_with_approval" && !b.manualOfficerId) {
    ctx.addIssue({ code: "custom", path: ["manualOfficerId"], message: "manualOfficerId is required for manual_with_approval" });
  }
  if (b.method !== "manual_with_approval" && b.manualOfficerId) {
    ctx.addIssue({ code: "custom", path: ["manualOfficerId"], message: "manualOfficerId is only valid for manual_with_approval" });
  }
};

export const allocateBody = z.object({
  caseId: uuid,
  method,
  candidates,
  manualOfficerId: uuid.optional(),
  ...factFields,
}).superRefine(requireManualPick);
export type AllocateBody = z.infer<typeof allocateBody>;

export const decideBody = z.object({
  decision: z.enum(["approve", "reject"]),
  remarks: text(1000).optional(),
  expectedVersion: z.coerce.number().int().min(1),
});
export type DecideBody = z.infer<typeof decideBody>;

/** Transfer order: reassign an allocated case to another court/officer under an authorising order. */
export const transferBody = z.object({
  toOfficerId: uuid,
  toCourtId: nullableUuid,
  toBenchId: nullableUuid,
  reason: text(1000),
  orderRef: text(200),
  partyIds: z.array(uuid).max(200).default([]),
  advocateIds: z.array(uuid).max(200).default([]),
  expectedVersion: z.coerce.number().int().min(1),
});
export type TransferBody = z.infer<typeof transferBody>;

/** Recusal: the allocated officer steps aside; the case is re-allocated from `candidates` by `method`. */
export const recuseBody = z.object({
  officerId: uuid.optional(),
  reason: text(1000),
  method,
  candidates,
  manualOfficerId: uuid.optional(),
  ...factFields,
  expectedVersion: z.coerce.number().int().min(1),
}).superRefine(requireManualPick);
export type RecuseBody = z.infer<typeof recuseBody>;

export const declareConflictBody = z.object({
  officerId: uuid,
  subjectKind: z.enum(CONFLICT_SUBJECT_KINDS),
  subjectRef: uuid,
  reason: text(1000),
});
export type DeclareConflictBody = z.infer<typeof declareConflictBody>;

export const listAllocationsQuery = z.object({
  caseId: uuid.optional(),
  officerId: uuid.optional(),
  status: z.enum(ALLOCATION_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export const listConflictsQuery = z.object({
  officerId: uuid.optional(),
  includeInactive: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
});
