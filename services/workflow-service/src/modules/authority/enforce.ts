import type { db } from "../../shared/db.js";
import type { InstanceRow } from "../instances/schema.js";
import * as repo from "./repo.js";
import type { RemoteAmount } from "../../shared/amount-client.js";
import {
  evaluateAuthority,
  type ActorScopes,
  type AuthorityDecision,
  type AuthorityScope,
  type AuthorityType,
} from "./domain.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * DEF-35 — authority-limit enforcement for the task engine.
 *
 * The CAP-025 matrix (workflow.authority_limits + the pure `evaluateAuthority` behind
 * POST /v1/workflow/authority/check) is run INSIDE the completion transaction on a human APPROVE.
 *
 * Amount: for FINANCIAL ref types (payroll_run, asset_disposal, procurement_*) it is read from the owning
 * service (shared/amount-client.ts) BEFORE the transaction and passed in as `remote`; nothing the creator put in
 * the instance context can lower it. For any other ref type, `instance.context.amountMinor` (integer paise, same
 * unit as `authority_limits.max_amount`) is used when present; absent means the instance is non-financial.
 *
 * Fail-closed rules once the tenant has ACTIVE limits of the instance's authority type and an amount applies:
 *  - a malformed context amount ("100.50", "1,00,000", negative, > 18 digits, unsafe number) is refused;
 *  - an actor who holds NO limit has no authority and is refused (no limit = no authority);
 *  - an actor over their limit is escalated to the covering office, or refused when none covers it.
 * Only "the tenant has configured no matrix" or "there is no amount" leaves the instance ungoverned.
 */
export type ContextAmount = { kind: "none" } | { kind: "amount"; minor: bigint } | { kind: "invalid" };

export type TaskAuthorityOutcome =
  | { kind: "not_governed" }
  | { kind: "within"; decision: AuthorityDecision }
  /** Over the actor's limit but an office up the chain covers it: route the task there. */
  | { kind: "escalate"; decision: AuthorityDecision; amount: bigint; to: { scopeType: AuthorityScope; scopeRef: string } }
  /** Over the actor's limit (or no limit at all) and no office covers it: the decision is refused. */
  | { kind: "exceeded"; decision: AuthorityDecision; amount: bigint; noLimit: boolean }
  /** The instance carries an amount that cannot be read as integer paise: refused, never ignored. */
  | { kind: "invalid_amount" };

/** Parse `context.amountMinor`: absent => none; integer paise => amount; anything else => invalid. */
export function contextAmount(ctx: Record<string, unknown> | null | undefined): ContextAmount {
  const raw = ctx?.amountMinor;
  if (raw === undefined || raw === null) return { kind: "none" };
  if (typeof raw === "bigint") return raw >= 0n ? { kind: "amount", minor: raw } : { kind: "invalid" };
  if (typeof raw === "number") return Number.isSafeInteger(raw) && raw >= 0 ? { kind: "amount", minor: BigInt(raw) } : { kind: "invalid" };
  if (typeof raw === "string" && /^\d{1,18}$/.test(raw)) return { kind: "amount", minor: BigInt(raw) };
  return { kind: "invalid" };
}

/**
 * The authority domain. For a FINANCIAL ref type it is always "financial": the ref type comes from the task row,
 * the creator controls `context` (POST /v1/workflow/instances accepts any object), so a creator-chosen
 * `context.authorityType` must never steer a payroll run / disposal / PO into a matrix with no limits.
 */
export function authorityTypeOf(ctx: Record<string, unknown> | null | undefined, financial = false): AuthorityType {
  if (financial) return "financial";
  return ctx?.authorityType === "administrative" ? "administrative" : "financial";
}

/** The scopes the actor acts under: each held role plus the user themself. */
export function actorScopesOf(actorId: string, roles: readonly string[]): ActorScopes {
  return {
    scopes: [
      ...roles.map((r) => ({ scopeType: "role" as const, scopeRef: r })),
      { scopeType: "user" as const, scopeRef: actorId },
    ],
  };
}

export async function checkTaskAuthority(
  tx: Tx,
  input: {
    tenantId: string; actorId: string; roles: readonly string[];
    instance: Pick<InstanceRow, "context">;
    /** Owning-service amount for a financial ref type (resolved before the tx); undefined for non-financial refs. */
    remote?: Extract<RemoteAmount, { kind: "amount" }> | undefined;
    /** The instance's ref type is financial (amount MUST come from `remote`; the context is never trusted). */
    financial?: boolean;
    onDate: string;
  },
): Promise<TaskAuthorityOutcome> {
  const authorityType = authorityTypeOf(input.instance.context, input.financial === true);
  const limits = (await repo.activeLimitsTx(tx, input.tenantId)).filter((l) => l.authorityType === authorityType);
  if (limits.length === 0) return { kind: "not_governed" };

  let amount: bigint;
  if (input.financial && !input.remote) return { kind: "invalid_amount" }; // limits exist but the record's amount was not resolved
  if (input.remote) {
    amount = input.remote.minor;
  } else {
    const c = contextAmount(input.instance.context);
    if (c.kind === "none") return { kind: "not_governed" };
    if (c.kind === "invalid") return { kind: "invalid_amount" };
    amount = c.minor;
  }

  const decision = evaluateAuthority(limits, actorScopesOf(input.actorId, input.roles), authorityType, amount, input.onDate);
  if (decision.withinActorAuthority) return { kind: "within", decision };
  if (decision.actorLimit !== null && decision.covered && decision.finalApprover) {
    return { kind: "escalate", decision, amount, to: { scopeType: decision.finalApprover.scopeType, scopeRef: decision.finalApprover.scopeRef } };
  }
  return { kind: "exceeded", decision, amount, noLimit: decision.actorLimit === null };
}
