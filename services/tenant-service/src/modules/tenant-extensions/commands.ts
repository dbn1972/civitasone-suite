/**
 * Tenant config command handlers (WRITE PATH) -- DEF-55.
 * Validate -> publish command -> return 202. The consumer does the durable DB write and the audit event.
 */
import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";

export type Accepted = { tenantId: string; status: "accepted"; correlationId: string };

/** "replace": a given section replaces the stored one (PATCH /config). "merge": shallow-merged into it (PATCH /modules, /feature-flags, /billing). */
export type TenantConfigPatchMode = "replace" | "merge";

export interface TenantConfigPatchPayload {
  tenantId: string;
  mode: TenantConfigPatchMode;
  modules?: Record<string, boolean> | undefined;
  featureFlags?: Record<string, boolean> | undefined;
  billing?: Record<string, unknown> | undefined;
}

export async function tenantConfigPatch(ctx: RequestContext, payload: TenantConfigPatchPayload): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.tenantConfigPatch, {
    messageId: id,
    type: COMMANDS.tenantConfigPatch,
    // The command is scoped to the TARGET tenant (a platform admin may patch another tenant), so the
    // worker's tenant GUC and the audit event both land on the tenant whose config changed.
    tenantId: payload.tenantId,
    actorId: ctx.actorId,
    correlationId: ctx.correlationId,
    schemaVersion: "1.0",
    payload,
  });
  return { tenantId: payload.tenantId, status: "accepted", correlationId: ctx.correlationId };
}
