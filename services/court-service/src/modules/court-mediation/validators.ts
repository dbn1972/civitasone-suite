import { z } from "zod";
import { isValidIsoDate } from "../working-calendar/domain.js";
import {
  REFERRAL_MODES, MEDIATOR_REF_TYPES, CONSENT_DECISIONS, SESSION_MODES, SESSION_STATUSES, SESSION_OUTCOMES,
  FAILURE_REASON_CODES, NOTE_VISIBILITIES,
} from "./domain.js";

const uuid = z.string().uuid();
const isoDate = z.string().trim().refine(isValidIsoDate, "must be a real YYYY-MM-DD date");
const version = z.coerce.number().int().min(1);

export const idParam = z.object({ id: uuid });
export const sessionParam = z.object({ id: uuid, sessionId: uuid });
export const caseParam = z.object({ id: uuid });

/** Referral (§29): case is the path param; referredBy defaults to the acting principal. */
export const referBody = z.object({
  referredBy: uuid.optional(),
  referralDate: isoDate,
  referralReason: z.string().trim().min(3).max(1000),
  referralMode: z.enum(REFERRAL_MODES).default("court_referred"),
  lokAdalatRef: z.string().trim().min(1).max(100).optional(),
});
export type ReferBody = z.infer<typeof referBody>;

/** Mediator is referenced BY ID ONLY (court officer or external-mediator record). mediatorActorId = their login principal. */
export const assignMediatorBody = z.object({
  mediatorRefType: z.enum(MEDIATOR_REF_TYPES),
  mediatorRefId: uuid,
  mediatorActorId: uuid.optional(),
  mediatorName: z.string().trim().min(1).max(200).optional(),
  expectedVersion: version,
});
export type AssignMediatorBody = z.infer<typeof assignMediatorBody>;

export const consentBody = z.object({
  partyId: uuid,
  partyActorId: uuid.optional(),
  decision: z.enum(CONSENT_DECISIONS),
  decidedOn: isoDate,
});
export type ConsentBody = z.infer<typeof consentBody>;

const partyIds = z.array(uuid).max(50);

export const recordSessionBody = z.object({
  sessionDate: isoDate,
  mode: z.enum(SESSION_MODES),
  locationRef: z.string().trim().min(1).max(200).optional(),
  status: z.enum(["scheduled", "held"]).default("scheduled"),
  attendedPartyIds: partyIds.default([]),
  mediatorAttended: z.boolean().default(false),
  outcome: z.enum(SESSION_OUTCOMES).optional(),
}).refine((b) => b.outcome === undefined || b.status === "held", { message: "an outcome can only be recorded for a held session", path: ["outcome"] });
export type RecordSessionBody = z.infer<typeof recordSessionBody>;

export const updateSessionBody = z.object({
  status: z.enum(SESSION_STATUSES).optional(),
  attendedPartyIds: partyIds.optional(),
  mediatorAttended: z.boolean().optional(),
  outcome: z.enum(SESSION_OUTCOMES).optional(),
  expectedVersion: version,
});
export type UpdateSessionBody = z.infer<typeof updateSessionBody>;

/** CONFIDENTIAL note (mediation privilege). Body is encrypted by the command before it leaves the request. */
export const addNoteBody = z.object({
  sessionId: uuid.optional(),
  visibility: z.enum(NOTE_VISIBILITIES).default("mediator_only"),
  body: z.string().trim().min(1).max(10_000),
});
export type AddNoteBody = z.infer<typeof addNoteBody>;

/** Settlement agreement. Money is BigInt PAISE as a digit string (or safe-integer number). */
export const settleBody = z.object({
  settlementSummary: z.string().trim().min(3).max(2000),
  settlementAmountMinor: z.union([z.string(), z.number()]).optional(),
  settlementDate: isoDate,
  lokAdalatRef: z.string().trim().min(1).max(100).optional(),
  expectedVersion: version,
});
export type SettleBody = z.infer<typeof settleBody>;

/** Failure report — a CODE from a closed vocabulary, never free text (the bench reads the outcome). */
export const failBody = z.object({ failureReasonCode: z.enum(FAILURE_REASON_CODES), expectedVersion: version });
export type FailBody = z.infer<typeof failBody>;

export const versionBody = z.object({ expectedVersion: version });
export type VersionBody = z.infer<typeof versionBody>;
