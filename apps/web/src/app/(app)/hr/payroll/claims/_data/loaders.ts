/** Employee claims — server-side loaders (never throw; failure => source "error"). */
import { fetchJson, type LoaderResult } from "@/app/_data/apiClient";
import { mapClaim, mapClaimRules, mapClaims, type Claim, type ClaimRuleRow } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getClaims(filters: { status?: string; claimType?: string; empId?: string } = {}): Promise<LoaderResult<Claim[]>> {
  const qs = new URLSearchParams();
  if (filters.status) qs.set("status", filters.status);
  if (filters.claimType) qs.set("claimType", filters.claimType);
  if (filters.empId && UUID.test(filters.empId)) qs.set("empId", filters.empId);
  const q = qs.toString();
  return fetchJson<unknown, Claim[]>(`/api/v1/payroll/claims${q ? `?${q}` : ""}`, [], {
    telemetryKey: "payroll.claims",
    mapResponse: mapClaims,
  });
}

export function getClaim(id: string): Promise<LoaderResult<Claim | null>> {
  return fetchJson<unknown, Claim | null>(`/api/v1/payroll/claims/${encodeURIComponent(id)}`, null, {
    telemetryKey: "payroll.claim",
    mapResponse: mapClaim,
  });
}

export function getClaimRules(): Promise<LoaderResult<ClaimRuleRow[]>> {
  return fetchJson<unknown, ClaimRuleRow[]>("/api/v1/payroll/claim-rules", [], {
    telemetryKey: "payroll.claim_rules",
    mapResponse: mapClaimRules,
  });
}
