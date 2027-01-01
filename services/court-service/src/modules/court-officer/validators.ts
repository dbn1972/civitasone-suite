import { z } from "zod";
import { isValidIsoDate, ASSIGNMENT_TYPES, OFFICER_STATUSES } from "./domain.js";

const isoDate = z.string().trim().refine(isValidIsoDate, "must be a real YYYY-MM-DD date");
const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().min(1).max(max);
/** Designation code: a config key shape (the tenant's officer_designation master decides validity). */
const designationCode = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "invalid designation code");
const version = z.coerce.number().int().min(1);

export const idParam = z.object({ id: uuid });
export const courtIdParam = z.object({ courtId: uuid });

// ─── Officer master ─────────────────────────────────────────────────────────────

const officerFields = {
  fullName: text(200),
  designation: designationCode,
  userId: uuid.optional(),
  employeeRef: text(64).optional(),
  email: z.string().trim().email().max(200).optional(),
  phone: text(32).optional(),
  dscRef: text(128).optional(),
  activeFrom: isoDate.optional(),
  activeTo: isoDate.optional(),
};
const activePeriodOk = (b: { activeFrom?: string | undefined; activeTo?: string | undefined }) =>
  !b.activeFrom || !b.activeTo || b.activeTo >= b.activeFrom;

export const registerOfficerBody = z.object({ officerCode: text(64), ...officerFields })
  .refine(activePeriodOk, { message: "activeTo must not precede activeFrom", path: ["activeTo"] });
export type RegisterOfficerBody = z.infer<typeof registerOfficerBody>;

export const updateOfficerBody = z.object({
  fullName: officerFields.fullName.optional(),
  designation: designationCode.optional(),
  userId: uuid.nullable().optional(),
  employeeRef: text(64).nullable().optional(),
  email: z.string().trim().email().max(200).nullable().optional(),
  phone: text(32).nullable().optional(),
  dscRef: text(128).nullable().optional(),
  activeFrom: isoDate.nullable().optional(),
  activeTo: isoDate.nullable().optional(),
  expectedVersion: version,
});
export type UpdateOfficerBody = z.infer<typeof updateOfficerBody>;

export const versionBody = z.object({ expectedVersion: version });
export type VersionBody = z.infer<typeof versionBody>;

export const listOfficersQuery = z.object({
  status: z.enum(OFFICER_STATUSES).optional(),
  designation: designationCode.optional(),
  q: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

// ─── Assignment lifecycle ───────────────────────────────────────────────────────

const assignmentDetail = {
  dscRef: text(128).optional(),
  jurisdiction: z.record(z.unknown()).optional(),
  allocationRulesRef: text(128).optional(),
  workloadLimit: z.coerce.number().int().min(0).max(100000).optional(),
  authorisationOrderRef: text(128).optional(),
  authorisationOrderDate: isoDate.optional(),
  reason: text(200).optional(),
};
const periodOk = (b: { effectiveFrom: string; effectiveTo?: string | undefined }) => !b.effectiveTo || b.effectiveTo >= b.effectiveFrom;

/** Assign an officer to a court (regular post, additional charge, or delegation). */
export const assignBody = z.object({
  courtId: uuid,
  designation: designationCode.optional(),
  assignmentType: z.enum(["regular", "additional_charge", "delegation"]).default("regular"),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.optional(),
  delegatedByOfficerId: uuid.optional(),
  ...assignmentDetail,
}).refine(periodOk, { message: "effectiveTo must not precede effectiveFrom", path: ["effectiveTo"] })
  .refine((b) => b.assignmentType !== "delegation" || !!b.delegatedByOfficerId,
    { message: "delegatedByOfficerId is required for a delegation", path: ["delegatedByOfficerId"] });
export type AssignBody = z.infer<typeof assignBody>;

/** Shorthand for additional charge (type fixed by the route). */
export const additionalChargeBody = z.object({
  courtId: uuid,
  designation: designationCode.optional(),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.optional(),
  ...assignmentDetail,
}).refine(periodOk, { message: "effectiveTo must not precede effectiveFrom", path: ["effectiveTo"] });
export type AdditionalChargeBody = z.infer<typeof additionalChargeBody>;

export const endAssignmentBody = z.object({
  effectiveTo: isoDate,
  reason: text(200).optional(),
  expectedVersion: version,
});
export type EndAssignmentBody = z.infer<typeof endAssignmentBody>;

/** Transfer: closes the current assignment the day before `effectiveFrom` and opens a new one. */
export const transferBody = z.object({
  toCourtId: uuid,
  designation: designationCode.optional(),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.optional(),
  expectedVersion: version,
  ...assignmentDetail,
}).refine(periodOk, { message: "effectiveTo must not precede effectiveFrom", path: ["effectiveTo"] });
export type TransferBody = z.infer<typeof transferBody>;

/** Name a substitute officer to cover an assignment for a period (leave / vacancy / delegation of charge). */
export const substituteBody = z.object({
  substituteOfficerId: uuid,
  designation: designationCode.optional(),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.optional(),
  ...assignmentDetail,
}).refine(periodOk, { message: "effectiveTo must not precede effectiveFrom", path: ["effectiveTo"] });
export type SubstituteBody = z.infer<typeof substituteBody>;

// ─── Queries ────────────────────────────────────────────────────────────────────

export const asOfQuery = z.object({
  asOf: isoDate.optional(),
  designation: designationCode.optional(),
  assignmentType: z.enum(ASSIGNMENT_TYPES).optional(),
});
export const officerAssignmentsQuery = z.object({
  asOf: isoDate.optional(),
  onlyActive: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
});
export const activeByTypeQuery = z.object({
  kind: z.enum(["additional_charge", "substitute", "delegation"]),
  asOf: isoDate.optional(),
  courtId: uuid.optional(),
});
