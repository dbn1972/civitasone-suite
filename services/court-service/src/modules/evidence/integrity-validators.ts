import { z } from "zod";

export const idParam = z.object({ id: z.string().uuid() });
const hex64 = z.string().trim().regex(/^[0-9a-fA-F]{64}$/, "must be a 64-char hex SHA-256");
const expectedVersion = z.coerce.number().int().min(1);
const text = (max: number) => z.string().trim().min(1).max(max);

export const recordCustodyBody = z.object({
  action: z.enum(["received", "accessed", "released"]),
  holder: z.string().trim().max(255).optional(),
  note: z.string().trim().max(2000).optional(),
});
export type RecordCustodyBody = z.infer<typeof recordCustodyBody>;

export const transferCustodyBody = z.object({
  toHolder: text(255),
  note: z.string().trim().max(2000).optional(),
});
export type TransferCustodyBody = z.infer<typeof transferCustodyBody>;

export const placeHoldBody = z.object({ reason: text(2000) });
export type PlaceHoldBody = z.infer<typeof placeHoldBody>;
export const releaseHoldBody = z.object({ releaseReason: text(2000), expectedVersion });
export type ReleaseHoldBody = z.infer<typeof releaseHoldBody>;

export const raiseObjectionBody = z.object({
  grounds: text(4000),
  raisedByParty: z.string().uuid().optional(),
});
export type RaiseObjectionBody = z.infer<typeof raiseObjectionBody>;
export const decideObjectionBody = z.object({
  decision: z.enum(["sustained", "overruled"]),
  remarks: z.string().trim().max(4000).optional(),
  expectedVersion,
});
export type DecideObjectionBody = z.infer<typeof decideObjectionBody>;

export const addVersionBody = z.object({
  kind: z.enum(["amended", "redacted"]),
  storageRef: z.string().trim().min(1).max(512),
  contentHash: hex64,
  note: z.string().trim().max(2000).optional(),
  /** Make this version the current one (supersedes the original's role) — refused under a legal hold. */
  makeCurrent: z.boolean().optional().default(false),
  expectedVersion,
});
export type AddVersionBody = z.infer<typeof addVersionBody>;

export const sealBody = z.object({ reason: text(2000), expectedVersion });
export type SealBody = z.infer<typeof sealBody>;
export const classifyBody = z.object({
  classification: z.enum(["public", "restricted", "confidential"]),
  reason: z.string().trim().max(2000).optional(),
  expectedVersion,
});
export type ClassifyBody = z.infer<typeof classifyBody>;

export const dscBody = z.object({ dscSignature: z.string().trim().min(1).max(65536) });
export type DscBody = z.infer<typeof dscBody>;

export const disposeBody = z.object({ reason: text(2000), expectedVersion });
export type DisposeBody = z.infer<typeof disposeBody>;

export const holdIdParam = z.object({ id: z.string().uuid() });
export const objectionIdParam = z.object({ id: z.string().uuid() });
