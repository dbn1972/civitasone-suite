import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { publishCommand, type Accepted } from "../../shared/publish.js";
import { COMMANDS } from "../../topics.js";
import { sealPii } from "../../shared/pii-crypto.js";

export type { Accepted };

export interface CreateRequestInput {
  applicantName: string;
  applicantPhone: string;
  originalServiceType: string;
  originalTransactionRef: string;
  originalAmountMinor?: string | undefined;
  refundAmountMinor: string;
  refundReason: string;
  description?: string | undefined;
  documents?: Array<{ docType: string; fileId: string; uploadedAt: string }> | undefined;
}

export async function createRequest(ctx: RequestContext, body: CreateRequestInput): Promise<Accepted> {
  const id = randomUUID();
  // DEF-12: seal applicant name/phone BEFORE publishing so neither the queue payload nor
  // refund_requests ever holds them in cleartext (same pattern as the bank account number).
  return publishCommand(ctx, COMMANDS.createRequest, id, {
    id,
    ...body,
    applicantName: sealPii(body.applicantName),
    applicantPhone: sealPii(body.applicantPhone),
  });
}

export async function submitRequest(ctx: RequestContext, id: string): Promise<Accepted> {
  return publishCommand(ctx, COMMANDS.submitRequest, id, { id });
}

export async function withdrawRequest(ctx: RequestContext, id: string): Promise<Accepted> {
  return publishCommand(ctx, COMMANDS.withdrawRequest, id, { id });
}
