import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";

export type Accepted = { id: string; status: string; correlationId: string };

async function pub(ctx: RequestContext, type: string, id: string, payload: Record<string, unknown>): Promise<Accepted> {
  await queue.publish(type, {
    messageId: randomUUID(), type, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { ...payload, id, tenantId: ctx.tenantId },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export const createLoan = (ctx: RequestContext, body: Record<string, unknown>) =>
  pub(ctx, COMMANDS.loanCreate, randomUUID(), body);
export const approveLoan = (ctx: RequestContext, id: string) =>
  pub(ctx, COMMANDS.loanApprove, id, {});
export const disburseLoan = (ctx: RequestContext, id: string) =>
  pub(ctx, COMMANDS.loanDisburse, id, {});
export const recordEmiPaid = (ctx: RequestContext, id: string) =>
  pub(ctx, COMMANDS.loanEmiPaid, id, {});
export const createAdvance = (ctx: RequestContext, body: Record<string, unknown>) =>
  pub(ctx, COMMANDS.salaryAdvanceCreate, randomUUID(), body);
export const approveAdvance = (ctx: RequestContext, id: string) =>
  pub(ctx, COMMANDS.salaryAdvanceApprove, id, {});
// GAP-HR-ADVANCES-02: reject command -- mirrors approveAdvance, carrying the
// mandatory rejection reason through to the consumer.
export const rejectAdvance = (ctx: RequestContext, id: string, reason: string) =>
  pub(ctx, COMMANDS.salaryAdvanceReject, id, { reason });

// GAP-HR-LOANS-02: records that an HR user exported the loans register.
export const recordLoansExport = (ctx: RequestContext, rowCount: number, filter: string | undefined) =>
  pub(ctx, COMMANDS.loanExportRecorded, randomUUID(), { rowCount, ...(filter ? { filter } : {}) });
