/**
 * Tenant config consumer -- the ONLY code that writes tenant.tenant_configs (DEF-55).
 * markProcessed (idempotency) -> apply write -> mandatory audit event, all in one transaction.
 */
import type { Queue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { eq } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS } from "../../topics.js";
import { tenantConfigs } from "../tenant/schema.js";
import { getOrInitConfig } from "./config-repo.js";
import type { TenantConfigPatchPayload } from "./commands.js";

const AUDIT_TOPIC = "audit.event.record";
const SECTIONS = ["modules", "featureFlags", "billing"] as const;

export function registerTenantConfigConsumers(queue: Queue): void {
  queue.subscribe<TenantConfigPatchPayload>(COMMANDS.tenantConfigPatch, async (msg) => {
    const p = msg.payload;
    await runWithTenant(p.tenantId, () =>
      db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        const existing = await getOrInitConfig(tx, p.tenantId);
        const next: Record<string, unknown> = {};
        const changed: string[] = [];
        for (const s of SECTIONS) {
          const given = p[s];
          if (given === undefined) { next[s] = existing[s]; continue; }
          next[s] = p.mode === "merge" ? { ...(existing[s] as object), ...given } : given;
          changed.push(s);
        }
        await tx.update(tenantConfigs).set({
          modules: next.modules as Record<string, boolean>,
          featureFlags: next.featureFlags as Record<string, boolean>,
          billing: next.billing as Record<string, unknown>,
          updatedAt: new Date(),
          updatedBy: msg.actorId,
        }).where(eq(tenantConfigs.tenantId, p.tenantId));
        await enqueue(tx as Parameters<typeof enqueue>[0], {
          topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: p.tenantId, actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            service: "tenant", action: "config_patch", resourceType: "tenant_config", resourceId: p.tenantId,
            outcome: "success", mode: p.mode, changedSections: changed,
          },
        });
      }),
    );
  });
}
