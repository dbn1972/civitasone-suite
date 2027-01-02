import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD").refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, "must be a real calendar date");

export const caseIdParam = z.object({ id: z.string().uuid() });

/** POST /v1/hrms/pension-cases -- open a retirement case (computed at once). Money inputs are integers in paise. */
export const openCaseBody = z.object({
  employeeId: z.string().uuid(),
  retirementType: z.enum(["superannuation", "voluntary", "premature"]),
  retirementDate: isoDate,
  daRatePct: z.number().min(0).max(500).default(50),
  commutePct: z.number().min(0).max(40).default(40),
  elBalanceDays: z.number().int().min(0).max(100000).default(0),
  ageNextBirthday: z.number().int().min(40).max(80).optional(),
  avgEmolumentsMinor: z.number().int().min(0).optional(),
}).strict();
export type OpenCaseBody = z.infer<typeof openCaseBody>;

export const recalcCaseBody = openCaseBody.omit({ employeeId: true }).partial().strict();
export const decideBody = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(500).nullable().default(null),
}).strict().refine((v) => v.decision === "approve" || (v.note ?? "").length >= 10, { message: "a rejection needs a note of at least 10 characters", path: ["note"] });

export const revisionBody = z.object({
  eventCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,32}$/, "e.g. 8TH_CPC"),
  effectiveFrom: isoDate,
  /** 2.57 is 25700: basis points of 1.00, so revision stays in exact integer arithmetic. */
  fitmentFactorBps: z.number().int().min(10000).max(50000),
  reason: z.string().trim().min(10).max(500),
}).strict();

export const familyAwardBody = z.object({
  employeeId: z.string().uuid(),
  beneficiaryName: z.string().trim().min(2).max(120),
  relationship: z.enum(["spouse", "child", "parent", "dependent_other"]),
  deathDate: isoDate,
}).strict();

export const caseListQuery = z.object({
  employeeId: z.string().uuid().optional(),
  status: z.enum(["computed", "pending_sanction", "sanctioned", "returned"]).optional(),
});
export const payableQuery = z.object({ asOf: isoDate.optional() });
