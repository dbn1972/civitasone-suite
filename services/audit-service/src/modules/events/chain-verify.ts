import type { Logger } from "pino";
import { sql } from "drizzle-orm";
import { withScheduledJobMetrics, captureError } from "@civitasone/observability";
import { scopedPlatformRead } from "../../shared/db.js";
import { auditEvents } from "./schema.js";
import { verifyTenantChainWatermarked } from "./repo.js";
import type { WatermarkedVerification } from "./domain.js";

/** Alert name referenced by docs/runbooks/audit.md FM-03. */
export const CHAIN_ALERT = "audit_hash_chain_verification_failure";
export const CHAIN_JOB = "audit_chain_verify";

type Log = Pick<Logger, "info" | "error">;

export type TenantChainResult = { tenantId: string; status: "verified" | "mismatch" } & WatermarkedVerification;

/** Cross-tenant id discovery (ids only) via the SELECT-only platform-bypass policy (migration 0040). */
export async function listChainTenantIds(): Promise<string[]> {
  const rows = await scopedPlatformRead(async (tx) => {
    const t = tx as unknown as {
      execute: (q: unknown) => Promise<unknown>;
      selectDistinct: (f: unknown) => { from: (t: unknown) => Promise<Array<{ tenantId: string }>> };
    };
    // The strict tenant policy casts app.tenant_id::uuid and is evaluated alongside the bypass policy;
    // a pooled connection can carry an empty-string GUC from an earlier tx, which makes that cast throw.
    // Pin it to the nil uuid (matches no rows) so only the bypass policy admits rows.
    await t.execute(sql`SELECT set_config('app.tenant_id', '00000000-0000-0000-0000-000000000000', true)`);
    return t.selectDistinct({ tenantId: auditEvents.tenantId }).from(auditEvents);
  });
  return rows.map((r) => r.tenantId);
}

/** Verify one tenant's chain; on mismatch log at error AND raise an alert (captured error + metric). */
export async function verifyAndAlert(tenantId: string, log?: Log): Promise<TenantChainResult> {
  // Alert iff any link break OR a hash mismatch on a row at/after HASH_VERIFY_WATERMARK; pre-watermark
  // (legacy, unreproducible) hashes are reported as legacyUnverifiable and never alert.
  const v = await verifyTenantChainWatermarked(tenantId);
  if (v.ok) return { tenantId, status: "verified", ...v };
  const detail = { alert: CHAIN_ALERT, tenantId, checked: v.checked, linkBreaks: v.linkBreaks, hashMismatches: v.hashMismatches, legacyUnverifiable: v.legacyUnverifiable };
  log?.error(detail, "audit hash-chain verification FAILED: possible tampering or corruption (runbook FM-03)");
  captureError(new Error(`${CHAIN_ALERT}: tenant ${tenantId}`), { service: "audit-service", ...detail });
  return { tenantId, status: "mismatch", ...v };
}

/**
 * Verify every tenant's chain. Throws after the full pass when any chain is broken, so the
 * scheduled-job wrapper records scheduled_job_runs_total{job,status="failure"} (alertable).
 */
export async function runChainVerification(log?: Log): Promise<TenantChainResult[]> {
  const results: TenantChainResult[] = [];
  for (const tenantId of await listChainTenantIds()) {
    try {
      results.push(await verifyAndAlert(tenantId, log));
    } catch (err) {
      log?.error({ err, tenantId }, "audit chain verification could not run for tenant");
      captureError(err, { service: "audit-service", alert: `${CHAIN_ALERT}_error`, tenantId });
      results.push({ tenantId, status: "mismatch", ok: false, checked: 0, linkBreaks: [], hashMismatches: [], legacyUnverifiable: 0 });
    }
  }
  const bad = results.filter((r) => r.status === "mismatch");
  if (bad.length > 0) throw new Error(`${CHAIN_ALERT}: ${bad.length} of ${results.length} tenant chains failed`);
  log?.info({ tenants: results.length }, "audit chain verification: all chains intact");
  return results;
}

/** Schedule the verifier. Default every 6h (AUDIT_CHAIN_VERIFY_INTERVAL_MS); first run after kickoff delay. */
export function startChainVerifyJob(log?: Log): NodeJS.Timeout {
  const intervalMs = Number(process.env.AUDIT_CHAIN_VERIFY_INTERVAL_MS ?? 6 * 3_600_000);
  const tick = (): void => {
    withScheduledJobMetrics(CHAIN_JOB, () => runChainVerification(log), { logger: log as never })
      .catch(() => { /* already logged + alerted + metered */ });
  };
  const kickoff = setTimeout(tick, Number(process.env.AUDIT_CHAIN_VERIFY_KICKOFF_MS ?? 60_000));
  kickoff.unref?.();
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return timer;
}
