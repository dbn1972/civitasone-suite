/** Transfer-order numbering + maker-checker (SoD) rules. */
import type { MovementKind } from "../request/domain.js";

/** Order-number prefix per movement kind (OWNER DECISION: numbering scheme). */
export const ORDER_PREFIX: Record<MovementKind, string> = {
  inter_district: "TRF-ID",
  inter_cadre: "TRF-IC",
  deputation: "DEP",
};

/** Indian financial year (Apr-Mar) of a YYYY-MM-DD date, e.g. 2026-08-15 -> "2026-27". */
export function financialYear(isoDate: string): string {
  const [y, m] = isoDate.split("-").map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export const sequenceScope = (kind: MovementKind, fy: string) => `${ORDER_PREFIX[kind]}/${fy}`;
export const formatOrderNumber = (scope: string, seq: number) => `${scope}/${String(seq).padStart(5, "0")}`;

/**
 * Maker-checker / segregation of duties: the approver (or rejecter) must not be the order's maker, the person who
 * raised the request, nor the employee being moved. Returns the violated role, or null when clean.
 *
 * KNOWN LIMIT (EMPLOYEE branch): `actorId` is the authenticated USER id (JWT `sub`) while `employeeId` is the Workforce
 * Core employee-record id. The request context carries no user->employee mapping claim, so the two id spaces cannot be
 * bridged inside this service; the branch fires only where they coincide (e.g. employee-id-keyed principals). The
 * effective self-approval barrier for a self-raised request is the REQUESTER check (the employee who raised it is its
 * createdBy); for an admin-raised request, closing this fully needs an `employee_id` claim (OWNER DECISION, flagged).
 * The branch is exercised by tests/lifecycle.test.ts ("employee-id == actor") and tests/domain.test.ts.
 */
export function sodViolation(
  actorId: string,
  o: { makerId: string | null; employeeId: string },
  requestCreatedBy: string | null,
): "MAKER" | "REQUESTER" | "EMPLOYEE" | null {
  if (o.makerId && actorId === o.makerId) return "MAKER";
  if (requestCreatedBy && actorId === requestCreatedBy) return "REQUESTER";
  if (actorId === o.employeeId) return "EMPLOYEE";
  return null;
}

export const SIGNING_STATE = "system_generated_unsigned"; // D-ST-12 OPEN: no digital-signature posture invented.
