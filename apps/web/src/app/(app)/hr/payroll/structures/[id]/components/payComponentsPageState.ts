import type { LoaderResult } from "@/app/_data/apiClient";

/**
 * F1 (HR/Payroll manual review): classify a /hr/payroll/structures/[id]/components load
 * outcome. The pay-components API answers 404 PAY_COMPONENTS_DISABLED while the
 * S8_PAY_COMPONENTS_ENABLED flag is off; fetchJson surfaces that as
 * { source:"error", status:404, errorCode:"PAY_COMPONENTS_DISABLED" }, which is NOT an
 * outage and must render as a clear "feature not enabled" state, not a generic load error.
 * A typed NOT_FOUND 404 means the structure id does not exist (-> notFound()).
 */
export type PayComponentsLoadState = "ok" | "feature-off" | "not-found" | "error";

export function payComponentsLoadState(
  res: Pick<LoaderResult<unknown>, "source" | "data" | "status" | "errorCode">,
): PayComponentsLoadState {
  if (res.source !== "error" && res.data != null) return "ok";
  if (res.status === 404 && res.errorCode === "PAY_COMPONENTS_DISABLED") return "feature-off";
  if (res.status === 404 && res.errorCode === "NOT_FOUND") return "not-found";
  // A 200 with an unusable body (mapResponse -> null) is treated as missing, as before.
  if (res.source !== "error") return "not-found";
  return "error";
}
