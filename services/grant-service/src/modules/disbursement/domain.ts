export function assertDisbursementWithinApproved(approvedMinor: bigint, alreadyDisbursedMinor: bigint, newAmountMinor: bigint): void {
  if (alreadyDisbursedMinor + newAmountMinor > approvedMinor) {
    throw new Error(`DISBURSEMENT_EXCEEDS_APPROVED: approved=${approvedMinor} disbursed=${alreadyDisbursedMinor} new=${newAmountMinor}`);
  }
}

export const MAX_DISBURSEMENT_RETRIES = 3;

export function canRetryDisbursement(retryCount: number): boolean {
  return retryCount < MAX_DISBURSEMENT_RETRIES;
}

/**
 * GAP-GRANTS-INSTALLMENTS-03: a release is only permitted while the funding
 * scheme ("grant") is active. A suspended or closed scheme must fail closed
 * server-side (the UI also blocks the control). Pure + unit-testable with no
 * DB — the consumer calls this on the scheme row's status.
 */
const RELEASE_BLOCKED_SCHEME_STATUSES = new Set(["suspended", "closed"]);

export function isSchemeReleasable(schemeStatus: string | null | undefined): boolean {
  if (!schemeStatus) return true; // unknown scheme → fall through to other gates
  return !RELEASE_BLOCKED_SCHEME_STATUSES.has(schemeStatus);
}

/**
 * GAP-GRANTS-INSTALLMENTS-03: the release-eligibility status of the grant an installment belongs to,
 * combining the application and its funding scheme. Anything other than "active" must not be released:
 *   cancelled  - the application was withdrawn / rejected / cancelled
 *   suspended  - the application is suspended, or the scheme is suspended / closed (same rule as isSchemeReleasable)
 *   completed  - fully paid out
 * Pure; shared by the installments read-model (so the UI can disable Release) and the consumer (authority).
 */
export type InstallmentGrantStatus = "active" | "completed" | "suspended" | "cancelled";

export function effectiveGrantStatus(applicationStatus: string, schemeStatus: string | null | undefined): InstallmentGrantStatus {
  if (applicationStatus === "withdrawn" || applicationStatus === "rejected" || applicationStatus === "cancelled") return "cancelled";
  if (applicationStatus === "completed") return "completed";
  if (applicationStatus === "suspended" || !isSchemeReleasable(schemeStatus)) return "suspended";
  return "active";
}

/**
 * Human-readable release number (REL-<year>-<first 8 hex of the disbursement id>). Derived, so it is stable and
 * unique per disbursement with no schema change; the PFMS transaction id stays separate as the bank reference.
 */
export function formatReleaseNo(id: string, when: Date | string | null | undefined): string {
  const d = when ? new Date(when as string) : new Date();
  const year = Number.isNaN(d.getTime()) ? new Date().getUTCFullYear() : d.getUTCFullYear();
  return `REL-${year}-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

/**
 * DEF-26: is `ref` a REAL payment-rail reference (bank UTR, PFMS transaction id, cheque number) rather than the
 * correlation key this service generates (`PFMS-MOCK-<id>`, `<mode>-<id>`) or placeholder text? A disbursement is
 * only marked paid on a real one. Pure.
 */
export function isRealRailReference(ref: unknown, d: { id: string; pfmsTxnId?: string | null }): ref is string {
  if (typeof ref !== "string") return false;
  const r = ref.trim();
  if (r.length < 6 || r.length > 64) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9/_.-]*$/.test(r)) return false;
  const lower = r.toLowerCase();
  if (d.pfmsTxnId && lower === d.pfmsTxnId.toLowerCase()) return false;
  if (lower.includes(d.id.toLowerCase())) return false;
  if (/^(pfms-mock|mock|test|dummy|synthetic|undefined|null|n\/a)/.test(lower)) return false;
  if (/^(pfms|dbt|cheque|rtgs|neft|grant)[-_][0-9a-f]{8}-[0-9a-f]{4}-/.test(lower)) return false;
  return true;
}

/**
 * DEF-26: sandbox-only escape hatch so non-production environments without a live rail can still complete a release.
 * FAIL CLOSED: it needs GRANT_ALLOW_UNVERIFIED_RAIL_REF=true AND an explicit sandbox deployment (NODE_ENV development|test,
 * or PFMS_SANDBOX=true when NODE_ENV is not production -- the same allowlist finance uses for PFMS). A stray flag on a
 * production (or unset-NODE_ENV) deployment is ignored.
 */
export function allowUnverifiedRailReference(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.GRANT_ALLOW_UNVERIFIED_RAIL_REF !== "true") return false;
  const nodeEnv = env.NODE_ENV ?? "";
  if (nodeEnv === "production") return false;
  return nodeEnv === "development" || nodeEnv === "test" || env.PFMS_SANDBOX === "true";
}
