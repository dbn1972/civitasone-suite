import { z } from "zod";

/** GAP-GRANTS-SCHEMES-NEW-03: closed sector list; mirrors CHECK chk_grant_schemes_sector (migration 0017). */
export const SCHEME_SECTORS = [
  "agriculture", "education", "health", "rural_development", "urban_development",
  "social_welfare", "skill_development", "culture_sports", "other",
] as const;

export const createSchemeBody = z.object({
  code:                   z.string().min(1).max(32),
  name:                   z.string().min(3).max(256),
  sanctionRef:            z.string().optional(),
  budgetMinor:            z.number().int().nonnegative(),
  minAmountMinor:         z.number().int().nonnegative().default(0),
  maxAmountMinor:         z.number().int().nonnegative(),
  currency:               z.string().length(3).default("INR"),
  openAt:                 z.string().datetime().optional(),
  closeAt:                z.string().datetime().optional(),
  /** Quarterly = 90, Half-yearly = 180, Annual = 365. Required for compliance monitoring. */
  reportingFrequencyDays: z.number().int().positive().optional(),
  sector:                 z.enum(SCHEME_SECTORS).optional(),
  description:            z.string().trim().max(2000).optional(),
  /** DEF-26: finance fund the scheme's releases post to (omit = the tenant's GENERAL fund). */
  fundId:                 z.string().uuid().optional(),
});
export type CreateSchemeBody = z.infer<typeof createSchemeBody>;

export const updateSchemeBody = z.object({
  name:                   z.string().min(3).max(256).optional(),
  sanctionRef:            z.string().optional(),
  budgetMinor:            z.number().int().nonnegative().optional(),
  maxAmountMinor:         z.number().int().nonnegative().optional(),
  openAt:                 z.string().datetime().optional(),
  closeAt:                z.string().datetime().optional(),
  reportingFrequencyDays: z.number().int().positive().optional(),
  sector:                 z.enum(SCHEME_SECTORS).optional(),
  description:            z.string().trim().max(2000).optional(),
  fundId:                 z.string().uuid().optional(),
}).refine(
  (body) => Object.keys(body).length > 0,
  { message: "at least one field must be provided to update" }
);
export type UpdateSchemeBody = z.infer<typeof updateSchemeBody>;

export const createCriterionBody = z.object({
  criterionKey:  z.enum(["age", "income", "category", "geography"]),
  minValue:      z.string().optional(),
  maxValue:      z.string().optional(),
  allowedValues: z.array(z.string()).optional(),
  description:   z.string().optional(),
});
export type CreateCriterionBody = z.infer<typeof createCriterionBody>;

export const idParam = z.object({ id: z.string().uuid() });

export const closeSchemeBody = z.object({
  // GAP-GRANTS-SCHEMES-DETAIL-02: optional close reason, recorded in the audit trail.
  reason: z.string().trim().min(1).max(1000).optional(),
});
export type CloseSchemeBody = z.infer<typeof closeSchemeBody>;
