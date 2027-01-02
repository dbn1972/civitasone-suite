/**
 * Government advances — client-side writes (wrap browserFetch via payrollCall).
 * Every write answers 202 Accepted; failures throw PayrollApiError.
 */
import { payrollCall } from "./http";

const BASE = "v1/payroll";

export interface AcceptedEnvelope {
  accepted?: boolean;
  [key: string]: unknown;
}

export function applyAdvance(body: {
  employeeId: string;
  typeCode: string;
  requestedMinor: number;
  principalInstalments: number;
  purpose?: string;
}): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/advances`, body);
}

export function sanctionAdvance(id: string, body: Record<string, unknown>): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/advances/${encodeURIComponent(id)}/sanction`, body);
}

export function rejectAdvance(id: string, reason: string): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/advances/${encodeURIComponent(id)}/reject`, { reason });
}

export function disburseAdvance(id: string, body: Record<string, unknown>): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/advances/${encodeURIComponent(id)}/disburse`, body);
}

export function forecloseAdvance(id: string, body: Record<string, unknown>): Promise<AcceptedEnvelope> {
  return payrollCall("POST", `${BASE}/advances/${encodeURIComponent(id)}/foreclose`, body);
}

export function setAdvanceType(code: string, body: Record<string, unknown>): Promise<AcceptedEnvelope> {
  return payrollCall("PUT", `${BASE}/advance-types/${encodeURIComponent(code)}`, body);
}
