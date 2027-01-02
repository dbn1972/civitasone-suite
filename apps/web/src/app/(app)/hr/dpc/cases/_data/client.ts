/** Browser-side DPC / seniority writes (BFF proxy). Each resolves to the 202 receipt or throws a plain-language error. */
import { hrmsPost, toReceipt, type AcceptedReceipt } from "../../../pension/_data/http";
import type { Recommendation } from "./types";

export type ScreenPayload = {
  vacancyYear: string;
  departmentId?: string;
  feederDesignationId: string;
  targetDesignationId: string;
  asOf?: string;
  vacancies: number;
  minQualifyingYears: number;
  aparBenchmarkGrade: number;
  aparYears: number;
  remarks?: string;
};
export type MeetingPayload = { meetingDate: string; venue?: string; chairperson: string; members: string[]; minutes: string };

export async function screenDpcCase(body: ScreenPayload): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost("v1/hrms/dpc/cases", body));
}

export async function submitPanel(
  caseId: string,
  recommendations: Array<{ employeeId: string; recommendation: Exclude<Recommendation, "pending">; remarks?: string }>,
): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`v1/hrms/dpc/cases/${encodeURIComponent(caseId)}/panel`, { recommendations }));
}

export async function recordMeeting(caseId: string, body: MeetingPayload): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`v1/hrms/dpc/cases/${encodeURIComponent(caseId)}/meeting`, body));
}

export async function proposePromotionOrder(caseId: string, body: { orderRef: string; effectiveDate: string }): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`v1/hrms/dpc/cases/${encodeURIComponent(caseId)}/promotion-orders`, body));
}

export async function decidePromotionOrder(orderId: string, decision: "approve" | "reject", note: string | null): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`v1/hrms/dpc/promotion-orders/${encodeURIComponent(orderId)}/decide`, { decision, ...(note ? { note } : {}) }));
}

export async function generateCadreList(body: { designationId: string; departmentId?: string; asOf?: string }): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost("v1/hrms/seniority/cadre-lists", body));
}
