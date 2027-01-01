/**
 * court-fee service — transactional building blocks other modules (filing §12, scrutiny §13.1,
 * certified-copy §30) can call INSIDE their own tx to price an action from the schedule.
 * Returns null when no schedule applies (callers decide whether that is an error).
 */
import * as repo from "./repo.js";
import { pickSchedule, computeFee, type FeeBreakdown, type FeeContext } from "./domain.js";
import type { FeeScheduleRow } from "./schema.js";

export type ResolvedFee = { schedule: FeeScheduleRow; breakdown: FeeBreakdown };

export async function resolveFeeTx(
  tx: repo.Writer, tenantId: string, ctx: FeeContext, input: { quantity?: number; claimValueMinor?: bigint | null },
): Promise<ResolvedFee | null> {
  const rows = await repo.listSchedulesTx(tx, tenantId, { feeType: ctx.feeType });
  const schedule = pickSchedule(rows, ctx);
  if (!schedule) return null;
  return { schedule, breakdown: computeFee(schedule, input) };
}
