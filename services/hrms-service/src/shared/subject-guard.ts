import { and, eq } from "drizzle-orm";
import type { db } from "./db.js";
import { hrmsEmployees } from "../modules/employee/schema.js";

/**
 * Self-interest guard for approval steps: true when the acting login is the login linked (user_ref) to the employee
 * the decision is ABOUT (the officer being promoted or pensioned). Such a decision must be taken by someone else,
 * on top of the maker != checker rule. An employee with no linked login cannot be the actor.
 */
export async function actorIsSubject(tx: Pick<typeof db, "select">, tenantId: string, employeeId: string, actorId: string): Promise<boolean> {
  const rows = await tx.select({ userRef: hrmsEmployees.userRef }).from(hrmsEmployees)
    .where(and(eq(hrmsEmployees.tenantId, tenantId), eq(hrmsEmployees.id, employeeId))).limit(1);
  return rows[0]?.userRef === actorId;
}
