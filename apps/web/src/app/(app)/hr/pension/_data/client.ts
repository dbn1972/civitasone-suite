/** Browser-side pension writes (BFF proxy). Each resolves to the 202 receipt or throws a plain-language error. */
import { hrmsPost, toReceipt, type AcceptedReceipt } from "./http";
import type { RetirementType, Relationship } from "./types";

export type OpenCasePayload = {
  employeeId: string;
  retirementType: RetirementType;
  retirementDate: string;
  daRatePct: number;
  commutePct: number;
  elBalanceDays: number;
  ageNextBirthday?: number;
  avgEmolumentsMinor?: number;
};
export type RecalcPayload = Partial<Omit<OpenCasePayload, "employeeId">>;

const base = "v1/hrms/pension-cases";

export async function openPensionCase(body: OpenCasePayload): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(base, body));
}
export async function recalculatePensionCase(id: string, body: RecalcPayload): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`${base}/${encodeURIComponent(id)}/recalculate`, body));
}
export async function proposePensionSanction(id: string): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`${base}/${encodeURIComponent(id)}/propose-sanction`, {}));
}
export async function decidePensionSanction(id: string, decision: "approve" | "reject", note: string | null): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`${base}/${encodeURIComponent(id)}/sanction`, { decision, note }));
}
export async function proposePensionRevision(
  caseId: string,
  body: { eventCode: string; effectiveFrom: string; fitmentFactorBps: number; reason: string },
): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`${base}/${encodeURIComponent(caseId)}/revisions`, body));
}
export async function decidePensionRevision(id: string, decision: "approve" | "reject", note: string | null): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`v1/hrms/pension-revisions/${encodeURIComponent(id)}/decide`, { decision, note }));
}
export async function proposeFamilyAward(body: { employeeId: string; beneficiaryName: string; relationship: Relationship; deathDate: string }): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost("v1/hrms/family-pension-awards", body));
}
export async function decideFamilyAward(id: string, decision: "approve" | "reject", note: string | null): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`v1/hrms/family-pension-awards/${encodeURIComponent(id)}/decide`, { decision, note }));
}
