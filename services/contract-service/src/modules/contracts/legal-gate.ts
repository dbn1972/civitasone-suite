/**
 * DEF-32: legal clearance gate for contract activation.
 *
 * A contract whose value is at or above LEGAL_CLEARANCE_THRESHOLD_MINOR (default Rs 1 crore, in paise) may only be
 * activated once legal-service has cleared a contract review for it (legal.contract_review.cleared, recorded by
 * legal-consumer.ts; the review's contractRef is the contract number, or the contract id). Applies only to a tenant that
 * has the Legal module: without it no clearance can ever arrive. An unknown module set counts as "has Legal".
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { tenantHasModule } from "../../shared/tenant-modules.js";
import { contractLegalClearances } from "./schema.js";
import { DomainError } from "./domain.js";

export const DEFAULT_LEGAL_CLEARANCE_THRESHOLD_MINOR = 1_000_000_000n;

export function legalClearanceThresholdMinor(): bigint {
  const raw = process.env.LEGAL_CLEARANCE_THRESHOLD_MINOR;
  if (raw && /^\d+$/.test(raw)) return BigInt(raw);
  return DEFAULT_LEGAL_CLEARANCE_THRESHOLD_MINOR;
}

export const hasLegalModule = (tenantId: string): Promise<boolean> => tenantHasModule(tenantId, "legal");

type Reader = Pick<typeof db, "select">;

export async function isContractClearedTx(tx: Reader, tenantId: string, contract: { id: string; contractNo: string }): Promise<boolean> {
  const rows = await tx.select({ reviewId: contractLegalClearances.reviewId }).from(contractLegalClearances)
    .where(and(eq(contractLegalClearances.tenantId, tenantId), inArray(contractLegalClearances.contractRef, [contract.contractNo, contract.id]))).limit(1);
  return rows.length > 0;
}

/** Pure decision: throws DomainError LEGAL_CLEARANCE_REQUIRED when the gate applies and no clearance exists. */
export function assertLegalCleared(input: { valueMinor: bigint; tenantHasLegal: boolean; cleared: boolean }): void {
  if (!input.tenantHasLegal || input.valueMinor < legalClearanceThresholdMinor() || input.cleared) return;
  throw new DomainError("LEGAL_CLEARANCE_REQUIRED", "a high-value contract needs legal clearance before it can be activated: request a contract review in Legal and have it cleared");
}

/** HTTP pre-check (the consumer re-checks under the row lock): reads the clearance in its own tenant transaction. */
export async function assertLegalClearedForActivation(tenantId: string, contract: { id: string; contractNo: string; valueMinor: bigint }): Promise<void> {
  if (contract.valueMinor < legalClearanceThresholdMinor()) return;
  const tenantHasLegal = await hasLegalModule(tenantId);
  const cleared = tenantHasLegal ? await db.transaction((tx) => isContractClearedTx(tx, tenantId, contract)) : false;
  assertLegalCleared({ valueMinor: contract.valueMinor, tenantHasLegal, cleared });
}
