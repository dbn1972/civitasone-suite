/**
 * DEF-35 — the monetary amount an approval decides, read from the OWNING service (workflow has no DB access to
 * other schemas and must not trust a creator-supplied number for a financial record).
 *
 * Same x-internal + x-service-secret boundary as the mandatory-document gate (tasks/doc-gate.ts). Fails CLOSED:
 * an unreachable / non-2xx / malformed answer is "unavailable", which the completion consumer turns into a retry
 * (and ultimately a dead-letter) — never a silent "no amount, so ungoverned".
 *
 * Ref types listed here are FINANCIAL: their amount always comes from the owning record. Any other ref type is
 * non-financial (leave, establishment file, citizen application ...) unless its creator put `amountMinor` in the
 * instance context.
 */
export type RemoteAmount =
  | { kind: "amount"; minor: bigint }
  | { kind: "unavailable" };

type Reader = (tenantId: string, refId: string) => Promise<RemoteAmount>;

const url = (env: string, dflt: string): string => process.env[env] ?? dflt;
const internal = (tenantId: string, json = false): Record<string, string> => ({
  "x-internal": "1",
  "x-service-secret": process.env.INTERNAL_SERVICE_SECRET ?? "",
  "x-tenant-id": tenantId,
  ...(json ? { "content-type": "application/json" } : {}),
});
const TIMEOUT = (): AbortSignal => AbortSignal.timeout(Number(process.env.AUTHORITY_AMOUNT_TIMEOUT_MS ?? 5000));
const UNAVAILABLE: RemoteAmount = { kind: "unavailable" };

/** Integer minor units as a string (possibly signed: a PO amendment delta), else null. */
function minorOf(v: unknown): bigint | null {
  if (typeof v === "string" && /^-?\d{1,18}$/.test(v)) return BigInt(v);
  return null;
}
const abs = (n: bigint): bigint => (n < 0n ? -n : n);
function rowsOf(body: unknown): Array<Record<string, unknown>> {
  const rows = Array.isArray(body) ? body : (body as { data?: unknown } | null)?.data;
  return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
}

function procurement(refType: string): Reader {
  return async (tenantId, refId) => {
    try {
      const res = await fetch(`${url("PROCUREMENT_SERVICE_URL", "http://127.0.0.1:3008")}/v1/procurement/approvals/ref-summaries`, {
        method: "POST", headers: internal(tenantId, true), body: JSON.stringify({ refs: [{ refType, refId }] }), signal: TIMEOUT(),
      });
      if (!res.ok) return UNAVAILABLE;
      const row = rowsOf(await res.json()).find((s) => s.refType === refType && s.refId === refId);
      const m = minorOf(row?.amountMinor);
      // An amendment's amount is a signed delta: the exposure is its magnitude.
      return m === null ? UNAVAILABLE : { kind: "amount", minor: abs(m) };
    } catch { return UNAVAILABLE; }
  };
}

const payrollRun: Reader = async (tenantId, refId) => {
  try {
    // By id (never a scan of the newest N runs: an older run would be unresolvable and dead-letter forever).
    const res = await fetch(`${url("PAYROLL_SERVICE_URL", "http://127.0.0.1:3013")}/v1/payroll/runs/${encodeURIComponent(refId)}`, { headers: internal(tenantId), signal: TIMEOUT() });
    if (!res.ok) return UNAVAILABLE;
    const row = (await res.json()) as Record<string, unknown> | null;
    if (row?.id !== refId) return UNAVAILABLE;
    // Authority is over the money the run pays out: gross.
    const m = minorOf(row?.grossMinor ?? row?.netMinor);
    return m === null ? UNAVAILABLE : { kind: "amount", minor: abs(m) };
  } catch { return UNAVAILABLE; }
};

/** The asset's book value: what writing it off removes from the books. */
const assetDisposal: Reader = async (tenantId, refId) => {
  try {
    const res = await fetch(`${url("ASSET_SERVICE_URL", "http://127.0.0.1:3015")}/v1/assets/pending-disposals/${encodeURIComponent(refId)}/amount`, { headers: internal(tenantId), signal: TIMEOUT() });
    if (!res.ok) return UNAVAILABLE;
    const body = (await res.json()) as { data?: { amountMinor?: unknown } };
    const m = minorOf(body.data?.amountMinor);
    return m === null ? UNAVAILABLE : { kind: "amount", minor: abs(m) };
  } catch { return UNAVAILABLE; }
};

export const FINANCIAL_REF_READERS: Readonly<Record<string, Reader>> = {
  payroll_run: payrollRun,
  asset_disposal: assetDisposal,
  procurement_indent: procurement("procurement_indent"),
  procurement_po: procurement("procurement_po"),
  procurement_po_amendment: procurement("procurement_po_amendment"),
};

export const isFinancialRefType = (refType: string | null | undefined): boolean =>
  !!refType && Object.hasOwn(FINANCIAL_REF_READERS, refType);

export async function resolveRefAmount(tenantId: string, refType: string, refId: string): Promise<RemoteAmount> {
  const read = FINANCIAL_REF_READERS[refType];
  return read ? read(tenantId, refId) : UNAVAILABLE;
}
