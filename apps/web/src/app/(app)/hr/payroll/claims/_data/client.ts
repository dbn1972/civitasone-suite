/** Employee claims — client-side writes + the no-write entitlement preview. */
import { payrollCall } from "../../govt-advances/_data/http";
import { mapEntitlement, type Entitlement } from "./types";

const BASE = "v1/payroll";

export interface AcceptedEnvelope {
  accepted?: boolean;
  [key: string]: unknown;
}

export function submitClaim(body: Record<string, unknown>): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/claims`, body);
}

/** Dry run: the same body as submitClaim, nothing is written. */
export async function previewEntitlement(body: Record<string, unknown>): Promise<Entitlement> {
  const raw = await payrollCall<unknown>("POST", `${BASE}/claims/entitlement-preview`, body);
  const mapped = mapEntitlement(raw);
  if (!mapped) throw new Error("entitlement preview returned an unexpected shape");
  return mapped;
}

export function verifyClaim(id: string, note?: string): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/claims/${encodeURIComponent(id)}/verify`, note ? { note } : {});
}

export function sanctionClaim(id: string, body: Record<string, unknown>): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/claims/${encodeURIComponent(id)}/sanction`, body);
}

export function rejectClaim(id: string, reason: string): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/claims/${encodeURIComponent(id)}/reject`, { reason });
}

export function recordClaimPayment(id: string, period?: string): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/claims/${encodeURIComponent(id)}/record-payment`, period ? { period } : {});
}

export function setClaimRule(code: string, body: Record<string, unknown>): Promise<AcceptedEnvelope> {
  return payrollCall("PUT", `${BASE}/claim-rules/${encodeURIComponent(code)}`, body);
}
