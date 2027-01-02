/** Browser-side calls for leave-policy versions (BFF proxy; paths without the /api prefix). */
import { hrmsGet, hrmsPost, toReceipt, type AcceptedReceipt } from "../../../pension/_data/http";
import { mapVersion } from "./mapVersion";
import type { ProposeVersionPayload, ResolvedPolicy } from "./types";
import { rec, str } from "../../../pension/_data/coerce";

export async function proposeVersion(body: ProposeVersionPayload): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost("v1/hrms/admin/leave-policy-versions", body));
}

export async function decideVersion(id: string, decision: "approve" | "reject", note: string | null): Promise<AcceptedReceipt> {
  return toReceipt(await hrmsPost(`v1/hrms/admin/leave-policy-versions/${encodeURIComponent(id)}/decide`, { decision, note }));
}

/** The policy version in force for a leave type on a date (approved row with the latest effective_from <= asOf). */
export async function resolvePolicy(leaveTypeCode: string, asOf?: string): Promise<ResolvedPolicy> {
  const qs = new URLSearchParams({ leaveTypeCode });
  if (asOf) qs.set("asOf", asOf);
  const o = rec(await hrmsGet(`v1/hrms/leave/policy/resolve?${qs.toString()}`)) ?? {};
  return { leaveTypeCode: str(o.leaveTypeCode, leaveTypeCode), asOf: str(o.asOf, asOf ?? ""), version: mapVersion(o.version) };
}
