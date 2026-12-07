/**
 * Approval Matrix — pure domain logic.
 *
 * Implements approval-matrix-by-value resolution for contracts.
 * Up to 5 threshold levels, each defining a minimum contract value (paise) and required role.
 *
 * The resolution function finds the highest level where contractValue >= minValuePaise.
 */

import { DomainError } from "../contracts/domain.js";

/** Maximum number of approval levels per tenant */
export const MAX_APPROVAL_LEVELS = 5;

export interface ApprovalLevel {
  minValuePaise: bigint;
  requiredRole: string;
}

/**
 * Resolve the appropriate approval level for a given contract value.
 * Finds the level with the highest minValuePaise that is <= contractValue.
 *
 * @param contractValue - Contract value in paise (bigint)
 * @param levels - Array of approval levels (unsorted input accepted)
 * @returns The matching ApprovalLevel, or null if no level matches (contract value below all thresholds)
 */
export function resolveApprovalLevel(contractValue: bigint, levels: ApprovalLevel[]): ApprovalLevel | null {
  if (levels.length === 0) return null;

  // Sort levels by minValuePaise descending to find the highest qualifying level first
  const sorted = [...levels].sort((a, b) => {
    if (a.minValuePaise > b.minValuePaise) return -1;
    if (a.minValuePaise < b.minValuePaise) return 1;
    return 0;
  });

  // Find the first (highest) level where contractValue >= minValuePaise
  for (const level of sorted) {
    if (contractValue >= level.minValuePaise) {
      return level;
    }
  }

  return null;
}

export class ApprovalDomainError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = "ApprovalDomainError";
  }
}

/**
 * DEF-36 - ENFORCEMENT of the matrix (it used to be advisory only).
 *
 * The level that governs a value is `resolveApprovalLevel(value)`. An actor satisfies it when they hold
 * the resolved level's `requiredRole` OR the `requiredRole` of any HIGHER level (a higher minValuePaise
 * is a more senior tier; seniority subsumes the lower tiers). `super_admin` is the apex role and always
 * satisfies. A tenant with no levels, or a value below every threshold, has no matrix requirement.
 */
export const MATRIX_APEX_ROLE = "super_admin";

export function allowedRolesForValue(value: bigint, levels: ApprovalLevel[]): string[] | null {
  const resolved = resolveApprovalLevel(value, levels);
  if (!resolved) return null;
  const roles = new Set<string>([MATRIX_APEX_ROLE]);
  for (const l of levels) if (l.minValuePaise >= resolved.minValuePaise) roles.add(l.requiredRole);
  return [...roles];
}

export function assertActorMeetsLevel(
  actorRoles: readonly string[], value: bigint, levels: ApprovalLevel[], action: string,
): void {
  const allowed = allowedRolesForValue(value, levels);
  if (!allowed) return;
  if (actorRoles.some((r) => allowed.includes(r))) return;
  const required = resolveApprovalLevel(value, levels)!.requiredRole;
  throw new DomainError(
    "APPROVAL_LEVEL_INSUFFICIENT",
    `${action} at value ${value} (paise) requires role '${required}' or higher per the approval-level matrix`,
  );
}

/**
 * Cumulative cap basis for an amendment: original value + the gross (absolute) movement of every
 * applied amendment + this one. Gross, not net, so +X then -X cannot be used to ratchet under a
 * threshold; and always >= the post-amendment value. The matrix level is resolved against THIS, so
 * repeated small amendments escalate to the higher tier once their total crosses a threshold.
 */
export function cumulativeAmendmentBasis(currentValue: bigint, appliedDeltas: bigint[], newDelta: bigint): bigint {
  const abs = (n: bigint): bigint => (n < 0n ? -n : n);
  const net = appliedDeltas.reduce((a, d) => a + d, 0n);
  const original = currentValue - net;
  return appliedDeltas.reduce((a, d) => a + abs(d), original) + abs(newDelta);
}
