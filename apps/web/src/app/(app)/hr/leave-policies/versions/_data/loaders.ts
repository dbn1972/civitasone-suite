/** Server-side reads for leave-policy versions. Envelope is { data }. Never throws: failure => source "error". */
import { fetchJson, type LoaderResult } from "@/app/_data/apiClient";
import { arr, pickData } from "../../../pension/_data/coerce";
import { mapVersion } from "./mapVersion";
import type { PolicyVersion } from "./types";

export function getPolicyVersions(leaveTypeCode?: string): Promise<LoaderResult<PolicyVersion[]>> {
  const qs = leaveTypeCode ? `?leaveTypeCode=${encodeURIComponent(leaveTypeCode)}` : "";
  return fetchJson<unknown, PolicyVersion[]>(`/api/v1/hrms/admin/leave-policy-versions${qs}`, [], {
    telemetryKey: "hr.leavePolicyVersions",
    mapResponse: (p) => arr(pickData(p)).map(mapVersion).filter((v): v is PolicyVersion => v !== null),
  });
}
