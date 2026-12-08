import type { db } from "../../shared/db.js";
import type { InstanceRow } from "../instances/schema.js";
import * as repo from "./repo.js";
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
 * The CAP-025 matrix (workflow.authority_limits + the pure `evaluateAuthority`
 * domain behind POST /v1/workflow/authority/check) existed but no completion
 * path consulted it, so an approver could approve an amount far above their
 * delegated limit. `checkTaskAuthority` is the same evaluation, run INSIDE the
 * completion transaction against the instance's amount.
 *
 * Where the amount lives: `instance.context.amountMinor` (integer paise, string
 * or number) — the unit `authority_limits.max_amount` uses. `context.authorityType`
 * ("financial" default | "administrative") picks the matrix. An instance with no
 * amount, a tenant with no active limits, or an actor who holds no limit at all
 * is NOT governed by the matrix (fail-open on "not configured", so enabling the
 * enforcement never bricks a tenant that has not set up delegation of power).
 * Only an actor who HAS a limit and whose limit is exceeded is stopped.
 */
export type TaskAuthorityOutcome =
  | { kind: "not_governed" }
  | { kind: "within"; decision: AuthorityDecision }
  /** Over the actor's limit but an office up the chain covers it: route the task there. */
  | { kind: "escalate"; decision: AuthorityDecision; amount: bigint; to: { scopeType: AuthorityScope; scopeRef: string } }
  /** Over the actor's limit and no office covers it: the decision is refused. */
  | { kind: "exceeded"; decision: AuthorityDecision; amount: bigint };

/** Integer paise from the instance context, or null when absent / malformed / negative. */
export function instanceAmountMinor(ctx: Record<string, unknown> | null | undefined): bigint | null {
  const raw = ctx?.amountMinor;
  if (typeof raw === "bigint") return raw >= 0n ? raw : null;
  if (typeof raw === "number") return Number.isSafeInteger(raw) && raw >= 0 ? BigInt(raw) : null;
  if (typeof raw === "string" && /^\d{1,18}$/.test(raw)) return BigInt(raw);
  return null;
}

export function authorityTypeOf(ctx: Record<string, unknown> | null | undefined): AuthorityType {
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
  input: { tenantId: string; actorId: string; roles: readonly string[]; instance: Pick<InstanceRow, "context">; onDate: string },
): Promise<TaskAuthorityOutcome> {
  const amount = instanceAmountMinor(input.instance.context);
  if (amount === null) return { kind: "not_governed" };
  const limits = await repo.activeLimitsTx(tx, input.tenantId);
  if (limits.length === 0) return { kind: "not_governed" };
  const decision = evaluateAuthority(limits, actorScopesOf(input.actorId, input.roles), authorityTypeOf(input.instance.context), amount, input.onDate);
  if (decision.actorLimit === null) return { kind: "not_governed" };
  if (decision.withinActorAuthority) return { kind: "within", decision };
  if (decision.covered && decision.finalApprover) {
    return { kind: "escalate", decision, amount, to: { scopeType: decision.finalApprover.scopeType, scopeRef: decision.finalApprover.scopeRef } };
  }
  return { kind: "exceeded", decision, amount };
}
