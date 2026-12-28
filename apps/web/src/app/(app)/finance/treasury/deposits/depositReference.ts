// Client-safe (no server imports): DepositLedgerTable is a client component.
/**
 * A deposit-ledger reference an operator can read. When no external instrument reference was
 * supplied the backend stores an internal correlation like "deposit_refund:<uuid>"; that uuid is
 * plumbing, never something to show a clerk, and the Event column already names the kind. Render
 * "\u2014" for those, and pass a real operator-entered reference through unchanged.
 */
export function formatDepositReference(reference: string | null): string {
  const r = (reference ?? "").trim();
  if (!r) return "\u2014";
  if (/^[a-z][a-z0-9_]*:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r)) return "\u2014";
  return r;
}
