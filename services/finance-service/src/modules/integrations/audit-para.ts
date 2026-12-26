/**
 * The human-readable audit-para number shown to finance operators.
 *
 * The audit-service is the system of record and assigns every para a readable number (`paraNo`)
 * when it is drafted; it now travels on the `audit.para.pending_recovery` event. Prefer it. Only an
 * older event emitted before paraNo was carried arrives without one, and then we fall back to the
 * historical `AUDIT-<paraId>` token, which at least stays unique per (tenant, para). Pure and
 * dependency-free so the consumer stays thin and this one rule is unit-tested in isolation.
 */
export function resolveAuditParaNo(p: { paraNo?: string | null; paraId: string }): string {
  const n = (p.paraNo ?? "").trim();
  return n.length > 0 ? n : `AUDIT-${p.paraId}`;
}
