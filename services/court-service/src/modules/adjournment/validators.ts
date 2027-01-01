import { z } from "zod";
import { zMoneyMinorStringNonNeg } from "@civitasone/schemas";
import { DELAY_ATTRIBUTIONS, isValidIsoDate, ADJOURNMENT_STATUSES } from "./domain.js";

const isoDate = z.string().trim().refine(isValidIsoDate, "must be a real YYYY-MM-DD date");
const kind = z.string().trim().min(1).max(32).regex(/^[a-z][a-z0-9_]*$/, "lowercase snake_case");

export const hearingIdParam = z.object({ id: z.string().uuid() });
export const adjournmentIdParam = z.object({ id: z.string().uuid() });
export const caseIdParam = z.object({ id: z.string().uuid() });

/** `?asOf=YYYY-MM-DD` on read endpoints (defaults to today's IST date, injected by the route). */
export const asOfQuery = z.object({ asOf: isoDate.optional() });

/** Record an adjournment request against a hearing (§20). */
export const requestAdjournmentBody = z.object({
  requestedByKind:    kind,
  requestingPartyId:  z.string().uuid().optional(),
  reason:             z.string().trim().min(3).max(4000),
  supportingDocRef:   z.string().trim().min(1).max(500).optional(),
  delayAttribution:   z.enum(DELAY_ATTRIBUTIONS).optional(),
});
export type RequestAdjournmentBody = z.infer<typeof requestAdjournmentBody>;

/** Amend a still-undecided request. `expectedVersion` is the optimistic-lock token. */
export const amendAdjournmentBody = z.object({
  reason:            z.string().trim().min(3).max(4000).optional(),
  supportingDocRef:  z.string().trim().min(1).max(500).optional(),
  delayAttribution:  z.enum(DELAY_ATTRIBUTIONS).optional(),
  expectedVersion:   z.coerce.number().int().min(1),
}).refine((b) => b.reason !== undefined || b.supportingDocRef !== undefined || b.delayAttribution !== undefined, {
  message: "at least one of reason, supportingDocRef, delayAttribution is required",
});
export type AmendAdjournmentBody = z.infer<typeof amendAdjournmentBody>;

/**
 * Decide a request (maker-checker). Approval REQUIRES `nextHearingDate`; `costImposedMinor` is
 * BigInt PAISE as a JSON-safe integer or decimal string (₹500 = "50000"); rejection REQUIRES remarks.
 */
export const decideAdjournmentBody = z.object({
  decision:          z.enum(["approved", "rejected"]),
  nextHearingDate:   isoDate.optional(),
  costImposedMinor:  zMoneyMinorStringNonNeg.optional(),
  delayAttribution:  z.enum(DELAY_ATTRIBUTIONS).optional(),
  officerRemarks:    z.string().trim().max(4000).optional(),
  expectedVersion:   z.coerce.number().int().min(1),
}).superRefine((b, ctx) => {
  if (b.decision === "approved" && !b.nextHearingDate) {
    ctx.addIssue({ code: "custom", path: ["nextHearingDate"], message: "nextHearingDate is required to approve" });
  }
  if (b.decision === "rejected") {
    if (!b.officerRemarks) ctx.addIssue({ code: "custom", path: ["officerRemarks"], message: "officerRemarks is required to reject" });
    if (b.costImposedMinor !== undefined && b.costImposedMinor !== "0") {
      ctx.addIssue({ code: "custom", path: ["costImposedMinor"], message: "cost can only be imposed on an approval" });
    }
  }
});
export type DecideAdjournmentBody = z.infer<typeof decideAdjournmentBody>;

export const listAdjournmentsQuery = z.object({
  status:          z.enum(ADJOURNMENT_STATUSES).optional(),
  requestedByKind: kind.optional(),
  caseId:          z.string().uuid().optional(),
  hearingId:       z.string().uuid().optional(),
  limit:           z.coerce.number().int().min(1).max(500).default(100),
});
